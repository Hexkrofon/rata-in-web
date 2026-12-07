import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt, createHash, createHmac, createPublicKey, verify as verifySignature, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTransport } from 'nodemailer';

const base = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(base, 'data'));
const uploadDir = path.join(dataDir, 'uploads');
mkdirSync(dataDir, { recursive: true });
// Keystore persisten: jangan commit / membagikan file ini.
const secretPath = path.join(dataDir, '.image-signing-key');
if (!existsSync(secretPath)) writeFileSync(secretPath, randomBytes(32).toString('hex'), {mode:0o600, flag:'wx'});
const imageSecret = readFileSync(secretPath, 'utf8').trim();
const BATAM_BOUNDS = { south:0.92, north:1.25, west:103.72, east:104.32 };
const inBatam = (lat,lng) => lat>=BATAM_BOUNDS.south && lat<=BATAM_BOUNDS.north && lng>=BATAM_BOUNDS.west && lng<=BATAM_BOUNDS.east;
const imageSignature = (filename, expiry) => createHmac('sha256', imageSecret).update(`${filename}:${expiry}`).digest('hex');
function signedImageUrl(filename) {
 const expiry = Math.floor(Date.now()/1000) + 3600*24;
 return `/uploads/${filename}?expires=${expiry}&signature=${imageSignature(filename,expiry)}`;
}
function validImageSignature(filename, searchParams) {
 const expiryString=searchParams.get('expires')||'', signature=searchParams.get('signature')||'';
 if (!/^\d{10,12}$/.test(expiryString) || !/^[a-f0-9]{64}$/.test(signature)) return false;
 const expiry=Number(expiryString);
 if (!Number.isSafeInteger(expiry) || expiry < Date.now()/1000 || expiry > Date.now()/1000 + 86401) return false;
 return timingSafeEqual(Buffer.from(signature,'hex'), Buffer.from(imageSignature(filename,expiry),'hex'));
}

mkdirSync(uploadDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'ratain.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, google_sub TEXT UNIQUE, role TEXT NOT NULL DEFAULT 'warga' CHECK(role IN ('warga','admin')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), street TEXT NOT NULL, region TEXT NOT NULL DEFAULT '', latitude REAL NOT NULL, longitude REAL NOT NULL, damage TEXT NOT NULL, severity TEXT NOT NULL CHECK(severity IN ('Ringan','Sedang','Berat')), note TEXT NOT NULL DEFAULT '', image_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Laporan Dikirim' CHECK(status IN ('Laporan Dikirim','Analisis AI','Diverifikasi','Proses Perbaikan','Selesai')), team TEXT NOT NULL DEFAULT '', admin_note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_reports_user ON reports(user_id);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_created ON reports(created_at);
CREATE TABLE IF NOT EXISTS report_history (id INTEGER PRIMARY KEY, report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE, status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_rate_limits_expiry ON rate_limits(reset_at);
CREATE TABLE IF NOT EXISTS password_resets (email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS google_setup_tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
`);
 // Migrasi aman untuk database lama yang dibuat sebelum Google Sign-In.
 const userColumns = db.prepare('PRAGMA table_info(users)').all().map(column => column.name);
 if (!userColumns.includes('google_sub')) db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
 if (!userColumns.includes('google_password_set')) db.exec('ALTER TABLE users ADD COLUMN google_password_set INTEGER NOT NULL DEFAULT 0');
 db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub)');
const PORT = Number(process.env.PORT || 3001);
const ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:5173';
// Pembatas disimpan di SQLite agar tetap berlaku setelah server di-restart.
// Alamat IP diambil dari socket, bukan X-Forwarded-For yang dapat dipalsukan klien.
const ipOf = req => req.socket.remoteAddress || 'unknown';
const rateKey = (scope, value) => scope + ':' + hash(value);
function checkLimit(key, max, windowMs, {consume=true}={}) {
 const now=Date.now();
 const row=db.prepare('SELECT count,reset_at FROM rate_limits WHERE key=?').get(key);
 if (!row || row.reset_at<=now) {
  if(consume) db.prepare('INSERT INTO rate_limits(key,count,reset_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET count=excluded.count,reset_at=excluded.reset_at').run(key,1,now+windowMs);
  return;
 }
 if(row.count>=max){
  const retryAfter=Math.max(1,Math.ceil((row.reset_at-now)/1000));
  throw error(429,`Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`,retryAfter);
 }
 if(consume) db.prepare('UPDATE rate_limits SET count=count+1 WHERE key=?').run(key);
}
function recordFailure(key,windowMs) {
 const now=Date.now();
 db.prepare(`INSERT INTO rate_limits(key,count,reset_at) VALUES(?,1,?)
  ON CONFLICT(key) DO UPDATE SET
  count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,
  reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END`)
  .run(key,now+windowMs,now,now);
}
function clearLimit(key){db.prepare('DELETE FROM rate_limits WHERE key=?').run(key);}
// Pembersihan sesekali, tidak pada setiap request.
let lastRateCleanup=Date.now();
function pruneLimits(){const now=Date.now();if(now-lastRateCleanup>3600000){db.prepare('DELETE FROM rate_limits WHERE reset_at<?').run(now);lastRateCleanup=now;}}
const activeReportUploads = new Set();
const statuses = ['Laporan Dikirim','Diverifikasi','Proses Perbaikan','Selesai'];
const severities = ['Ringan','Sedang','Berat'];
const hash = s => createHash('sha256').update(s).digest('hex');
const passwordHash = p => {const salt=randomBytes(16).toString('hex');return salt+':'+scryptSync(p,salt,64).toString('hex');};
function verifyPassword(p, stored){try{const [salt,encoded]=stored.split(':');return timingSafeEqual(scryptSync(p,salt,64),Buffer.from(encoded,'hex'));}catch{return false;}}
function reportCode(id, created){return `RTN-${created.slice(0,4)}-${String(id).padStart(4,'0')}`;}
function publicReport(r){const status=r.status==='Analisis AI'?'Laporan Dikirim':r.status;return {...r,status,code:reportCode(r.id,r.created_at),image_url:signedImageUrl(r.image_name),progress:(statuses.indexOf(status)+1)*25};}
function json(res,status,value,origin){const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};if(origin===ORIGIN)Object.assign(headers,{'Access-Control-Allow-Origin':ORIGIN,'Vary':'Origin','Access-Control-Allow-Headers':'Content-Type, Authorization','Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS'});res.writeHead(status,headers);res.end(JSON.stringify(value));}
function error(status,message,retryAfter){return Object.assign(new Error(message),{status,retryAfter});}
async function body(req){if(!/^application\/json(?:\s*;|\s*$)/i.test(req.headers['content-type']||''))throw error(415,'Gunakan Content-Type: application/json');let chunks=[],size=0;for await(const chunk of req){size+=chunk.length;if(size>9*1024*1024)throw error(413,'Data terlalu besar (maksimum 6 MB foto)');chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}');}catch{throw error(400,'Format JSON tidak valid');}}
function auth(req,admin=false){const token=(req.headers.authorization||'').match(/^Bearer (\S+)$/)?.[1];if(!token)throw error(401,'Silakan masuk terlebih dahulu');const u=db.prepare('SELECT u.id,u.name,u.email,u.role,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?').get(hash(token),Date.now());if(!u)throw error(401,'Sesi tidak valid atau kedaluwarsa');if(admin&&u.role!=='admin')throw error(403,'Hanya admin yang dapat mengakses');return u;}
function validString(v,label,max=255){if(typeof v!=='string'||!v.trim()||v.length>max)throw error(400,`${label} tidak valid`);return v.trim();}
function fileFromDataUrl(data){if(typeof data!=='string')throw error(400,'Foto wajib diunggah');const match=data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);if(!match)throw error(400,'Foto harus JPG, PNG, atau WEBP base64');const bytes=Buffer.from(match[2],'base64');if(bytes.toString('base64').replace(/=+$/,'')!==match[2].replace(/=+$/,''))throw error(400,'Data foto base64 tidak valid');if(bytes.length<20||bytes.length>6*1024*1024)throw error(400,'Ukuran foto harus antara 20 byte dan 6 MB');const [type]=match.slice(1);const valid=type==='png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):type==='jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';if(!valid)throw error(400,'Isi foto tidak sesuai format');const name=randomBytes(18).toString('hex')+'.'+(type==='jpeg'?'jpg':type);writeFileSync(path.join(uploadDir,name),bytes,{flag:'wx'});return name;}
function smtpConfig() {
 const host=process.env.SMTP_HOST,port=Number(process.env.SMTP_PORT||587),user=process.env.SMTP_USER,password=process.env.SMTP_PASS,from=process.env.SMTP_FROM||user;
 if(!host||!Number.isInteger(port)||port<1||port>65535||!user||!password||!from)throw error(503,'Layanan email belum dikonfigurasi. Hubungi administrator.');
 return {host,port,secure:port===465,auth:{user,pass:password},from};
}
async function sendPasswordResetEmail(email, code) {
 const {from,...config}=smtpConfig(),transport=createTransport(config);
 try {
  await transport.sendMail({from,to:email,subject:'Kode reset password Rata.in',text:`Kode reset password Anda: ${code}. Kode berlaku selama 10 menit. Jika Anda tidak meminta reset password, abaikan email ini.`,html:`<p>Kode reset password Rata.in Anda:</p><p style="font-size:28px;font-weight:bold;letter-spacing:8px">${code}</p><p>Kode berlaku selama 10 menit. Jika Anda tidak meminta reset password, abaikan email ini.</p>`});
 } catch(e) {
  console.error('Gagal mengirim email reset password:',e);
  throw error(502,'Email reset password gagal dikirim. Coba lagi nanti.');
 } finally {
  transport.close();
 }
}
function verifyResetCode(email,code) {
 const reset=db.prepare('SELECT code_hash,expires_at,attempts FROM password_resets WHERE email=?').get(email);
 if(!reset||reset.expires_at<=Date.now()){db.prepare('DELETE FROM password_resets WHERE email=?').run(email);throw error(400,'Kode verifikasi tidak valid atau sudah kedaluwarsa');}
 if(reset.attempts>=5){db.prepare('DELETE FROM password_resets WHERE email=?').run(email);throw error(429,'Terlalu banyak percobaan. Minta kode baru.');}
 const expected=Buffer.from(reset.code_hash,'hex'),actual=Buffer.from(hash(`${email}:${code}`),'hex');
 if(!timingSafeEqual(expected,actual)){
  const attempts=reset.attempts+1;
  if(attempts>=5)db.prepare('DELETE FROM password_resets WHERE email=?').run(email);
  else db.prepare('UPDATE password_resets SET attempts=? WHERE email=?').run(attempts,email);
  throw error(400,'Kode verifikasi tidak valid atau sudah kedaluwarsa');
 }
}
let googleJwksCache = null;
let googleJwksExpiresAt = 0;
async function getGoogleJwks(forceRefresh=false) {
 if(!forceRefresh&&googleJwksCache&&googleJwksExpiresAt>Date.now())return googleJwksCache;
 const response=await fetch('https://www.googleapis.com/oauth2/v3/certs',{signal:AbortSignal.timeout(7000)});
 if(!response.ok)throw error(502,'Tidak dapat memverifikasi identitas Google saat ini.');
 const data=await response.json();
 if(!Array.isArray(data.keys))throw error(502,'Kunci verifikasi Google tidak valid.');
 const maxAge=Number(/max-age=(\\d+)/i.exec(response.headers.get('cache-control')||'')?.[1]||3600);
 googleJwksCache=data.keys;
 googleJwksExpiresAt=Date.now()+Math.min(Math.max(maxAge,60),86400)*1000;
 return googleJwksCache;
}
async function verifyGoogleCredential(credential,clientId) {
 const parts=credential.split('.');
 if(parts.length!==3||credential.length>12000)throw error(401,'Credential Google tidak valid.');
 let header,claims;
 try {
  header=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
  claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
 } catch { throw error(401,'Credential Google tidak valid.'); }
 if(header.alg!=='RS256'||typeof header.kid!=='string')throw error(401,'Algoritma token Google tidak didukung.');
 let keys;
 try { keys=await getGoogleJwks(); }
 catch(e) { if(e.status)throw e; throw error(502,'Tidak dapat memverifikasi identitas Google saat ini.'); }
 let jwk=keys.find(key=>key.kid===header.kid&&key.kty==='RSA'&&key.use==='sig');
 if(!jwk) {
  try { keys=await getGoogleJwks(true); }
  catch(e) { if(e.status)throw e; throw error(502,'Tidak dapat memverifikasi identitas Google saat ini.'); }
  jwk=keys.find(key=>key.kid===header.kid&&key.kty==='RSA'&&key.use==='sig');
 }
 if(!jwk)throw error(401,'Kunci tanda tangan token Google tidak dikenal.');
 let signatureValid=false;
 try {
  const publicKey=createPublicKey({key:jwk,format:'jwk'});
  signatureValid=verifySignature('RSA-SHA256',Buffer.from(`${parts[0]}.${parts[1]}`),publicKey,Buffer.from(parts[2],'base64url'));
 } catch { signatureValid=false; }
 if(!signatureValid)throw error(401,'Tanda tangan token Google tidak valid.');
 const now=Math.floor(Date.now()/1000);
 const audienceValid=claims.aud===clientId||(Array.isArray(claims.aud)&&claims.aud.includes(clientId));
 const authorizedPartyValid=!claims.azp||claims.azp===clientId;
 const issuerValid=['accounts.google.com','https://accounts.google.com'].includes(claims.iss);
 if(!issuerValid||!audienceValid||!authorizedPartyValid||!claims.sub||!claims.email||
    !(claims.email_verified===true||claims.email_verified==='true')||
    !Number.isFinite(Number(claims.exp))||Number(claims.exp)<=now||
    !Number.isFinite(Number(claims.iat))||Number(claims.iat)>now+60) {
  throw error(401,'Identitas Google tidak valid atau email belum terverifikasi.');
 }
 return claims;
}
function getReport(id){const row=db.prepare('SELECT * FROM reports WHERE id=?').get(id);if(!row)throw error(404,'Laporan tidak ditemukan');return row;}
function history(id){return db.prepare('SELECT status,note,created_at FROM report_history WHERE report_id=? ORDER BY id').all(id);}
const server=http.createServer(async(req,res)=>{
 const origin=req.headers.origin;
 try{
  if(req.method==='OPTIONS'){if(origin!==ORIGIN)throw error(403,'Origin tidak diizinkan');res.writeHead(204,{'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,PATCH,OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization','Vary':'Origin'});return res.end();}
  const url=new URL(req.url,'http://localhost');const p=url.pathname;
  pruneLimits();
  // Maksimal 60 GET API/menit per IP; endpoint health dikecualikan.
  if(req.method==='GET'&&p.startsWith('/api/')&&p!=='/api/health')checkLimit(rateKey('read-ip',ipOf(req)),60,60000);
  if(req.method==='GET'&&p==='/api/health')return json(res,200,{ok:true,service:'Rata.in API'},origin);
  if(req.method==='GET'&&/^\/uploads\/[a-f0-9]{36}\.(jpg|png|webp)$/.test(p)){
   const filename=p.split('/').pop();const dest=path.join(uploadDir,filename);if(!validImageSignature(filename,url.searchParams))throw error(403,'Tautan foto tidak valid atau kedaluwarsa');if(!existsSync(dest))throw error(404,'Foto tidak ditemukan');const ext=path.extname(filename);res.writeHead(200,{'Content-Type':ext==='.jpg'?'image/jpeg':ext==='.png'?'image/png':'image/webp','Cache-Control':'private, max-age=300','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; sandbox"});return res.end(readFileSync(dest));
  }
  if(req.method==='POST'&&p==='/api/auth/register'){
   // Maksimal 3 percobaan registrasi/jam per IP.
   checkLimit(rateKey('register-ip',ipOf(req)),3,3600000);
   const b=await body(req);const name=validString(b.name,'Nama',120),email=validString(b.email,'Email',254).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw error(400,'Email tidak valid');if(typeof b.password!=='string'||b.password.length<8||b.password.length>128)throw error(400,'Password minimal 8 karakter');try{db.prepare('INSERT INTO users(name,email,password_hash) VALUES(?,?,?)').run(name,email,passwordHash(b.password));}catch(e){if(e.code?.startsWith('ERR_SQLITE_CONSTRAINT'))throw error(409,'Email sudah terdaftar');throw e;}return json(res,201,{message:'Akun berhasil dibuat'},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/password-reset/request'){
   const b=await body(req),email=validString(b.email,'Email',254).toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw error(400,'Email tidak valid');
   checkLimit(rateKey('password-reset-ip',ipOf(req)),10,900000);
   checkLimit(rateKey('password-reset-email',email),3,900000);
   smtpConfig();
   const code=randomInt(0,10000).toString().padStart(4,'0');
   const user=db.prepare('SELECT id FROM users WHERE email=?').get(email);
   if(user){
    db.prepare('INSERT INTO password_resets(email,code_hash,expires_at,attempts) VALUES(?,?,?,0) ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,expires_at=excluded.expires_at,attempts=0').run(email,hash(`${email}:${code}`),Date.now()+10*60*1000);
    try { await sendPasswordResetEmail(email,code); }
    catch(e) { db.prepare('DELETE FROM password_resets WHERE email=?').run(email); throw e; }
   }
   return json(res,200,{message:'Jika email terdaftar, kode verifikasi telah dikirim.'},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/password-reset/verify'){
   const b=await body(req),email=validString(b.email,'Email',254).toLowerCase(),code=String(b.otp||'');
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{4}$/.test(code))throw error(400,'Email atau kode verifikasi tidak valid');
   verifyResetCode(email,code);
   return json(res,200,{message:'Kode verifikasi valid'},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/password-reset/complete'){
   const b=await body(req),email=validString(b.email,'Email',254).toLowerCase(),code=String(b.otp||''),password=b.password;
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{4}$/.test(code))throw error(400,'Email atau kode verifikasi tidak valid');
   if(typeof password!=='string'||password.length<8||password.length>128)throw error(400,'Password minimal 8 karakter');
   verifyResetCode(email,code);
   const user=db.prepare('SELECT id FROM users WHERE email=?').get(email);
   if(!user)throw error(400,'Kode verifikasi tidak valid atau sudah kedaluwarsa');
   db.exec('BEGIN IMMEDIATE');
   try {
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash(password),user.id);
    db.prepare('DELETE FROM password_resets WHERE email=?').run(email);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    db.exec('COMMIT');
   } catch(e) { if(db.isTransaction)db.exec('ROLLBACK');throw e; }
   return json(res,200,{message:'Password berhasil diubah'},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/login'){
   const b=await body(req),email=String(b.email||'').trim().toLowerCase();
   const ipKey=rateKey('login-ip',ipOf(req)), accountKey=rateKey('login-account',email);
   // Lockout berbasis IP dan akun, termasuk jika IP berubah-ubah.
   checkLimit(ipKey,20,900000,{consume:false});
   checkLimit(accountKey,5,900000,{consume:false});
   const u=db.prepare('SELECT * FROM users WHERE email=?').get(email);
   if(!u||!verifyPassword(String(b.password||''),u.password_hash)){
    recordFailure(ipKey,900000);recordFailure(accountKey,900000);
    throw error(401,'Email atau password salah');
   }
   clearLimit(accountKey);clearLimit(ipKey);
   const token=randomBytes(32).toString('hex');db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token),u.id,Date.now()+7*86400000);return json(res,200,{token,user:{id:u.id,name:u.name,email:u.email,role:u.role,created_at:u.created_at}},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/google'){
   const clientId=process.env.GOOGLE_CLIENT_ID;
   if(!clientId)throw error(503,'Google Sign-In belum dikonfigurasi oleh administrator.');
   checkLimit(rateKey('google-login-ip',ipOf(req)),20,900000);
   const b=await body(req),credential=validString(b.credential,'Credential Google',12000);
   const claims=await verifyGoogleCredential(credential,clientId);
   const email=String(claims.email).trim().toLowerCase();
   console.log("Google email diagnostic:", {
  emailType: typeof claims.email,
  emailLength: email.length,
  emailValid: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email),
  emailCharacters: [...email].map(c => c.charCodeAt(0))
});
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw error(401,'Email Google tidak valid.');
   let user=db.prepare('SELECT id,name,email,role,created_at,google_password_set FROM users WHERE google_sub=?').get(claims.sub);
   if(!user){
    const existing=db.prepare('SELECT id FROM users WHERE email=?').get(email);
    if(existing)throw error(409,'Email ini sudah memiliki akun Rata.in. Masuk dengan metode sebelumnya terlebih dahulu; akun belum ditautkan otomatis.');
    const name=String(claims.name||email.split('@')[0]).trim().slice(0,120)||email.split('@')[0];
    try {
     const result=db.prepare('INSERT INTO users(name,email,password_hash,google_sub,google_password_set) VALUES(?,?,?,?,0)').run(name,email,passwordHash(randomBytes(32).toString('hex')),claims.sub);
     user=db.prepare('SELECT id,name,email,role,created_at,google_password_set FROM users WHERE id=?').get(Number(result.lastInsertRowid));
    } catch(e) {
     if(e.code?.startsWith('ERR_SQLITE_CONSTRAINT'))throw error(409,'Akun Google sudah terhubung atau email sudah digunakan.');
     throw e;
    }
   }
   // Akun Google yang belum menetapkan password harus menyelesaikan setup satu kali.
   if(!user.google_password_set){
    const setupToken=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO google_setup_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(setupToken),user.id,Date.now()+10*60*1000);
    return json(res,200,{setupRequired:true,setupToken,user:{id:user.id,name:user.name,email:user.email,role:user.role}},origin);
   }
   const token=randomBytes(32).toString('hex');
   db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token),user.id,Date.now()+7*86400000);
   return json(res,200,{token,user:{id:user.id,name:user.name,email:user.email,role:user.role,created_at:user.created_at}},origin);
  }
  if(req.method==='POST'&&p==='/api/auth/google/complete-setup'){
   const b=await body(req),setupToken=validString(b.setupToken,'Token setup',128),password=b.password;
   if(typeof password!=='string'||password.length<8||password.length>128)throw error(400,'Password minimal 8 karakter dan maksimal 128 karakter.');
   const pending=db.prepare('SELECT user_id FROM google_setup_tokens WHERE token_hash=? AND expires_at>?').get(hash(setupToken),Date.now());
   if(!pending)throw error(401,'Sesi pembuatan password tidak valid atau sudah kedaluwarsa. Silakan ulangi login Google.');
   const user=db.prepare('SELECT id,name,email,role,created_at,google_password_set FROM users WHERE id=? AND google_sub IS NOT NULL').get(pending.user_id);
   if(!user)throw error(404,'Akun Google tidak ditemukan.');
   db.exec('BEGIN IMMEDIATE');
   try {
    db.prepare('UPDATE users SET password_hash=?,google_password_set=1 WHERE id=?').run(passwordHash(password),user.id);
    db.prepare('DELETE FROM google_setup_tokens WHERE user_id=?').run(user.id);
    const token=randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(hash(token),user.id,Date.now()+7*86400000);
    db.exec('COMMIT');
    return json(res,200,{token,user:{id:user.id,name:user.name,email:user.email,role:user.role,created_at:user.created_at}},origin);
   } catch(e) { if(db.isTransaction)db.exec('ROLLBACK'); throw e; }
  }
  if(req.method==='POST'&&p==='/api/auth/logout'){auth(req);db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hash(req.headers.authorization.slice(7)));return json(res,200,{message:'Berhasil keluar'},origin);}
  if(req.method==='GET'&&p==='/api/auth/me')return json(res,200,{user:auth(req)},origin);
  if(req.method==='POST'&&p==='/api/reports'){
   const u=auth(req);
   // Cooldown persisten: 1 laporan setiap 60 detik untuk tiap akun.
   const latest=db.prepare("SELECT CAST(strftime('%s',created_at) AS INTEGER) AS timestamp FROM reports WHERE user_id=? ORDER BY id DESC LIMIT 1").get(u.id);
   if(latest){const remaining=60-(Math.floor(Date.now()/1000)-latest.timestamp);if(remaining>0)throw error(429,`Tunggu ${remaining} detik sebelum mengirim laporan lagi.`,remaining);}
   if(activeReportUploads.has(u.id))throw error(429,'Laporan sebelumnya masih diproses. Coba lagi sebentar.',2);
   activeReportUploads.add(u.id);
   try {
   const b=await body(req),street=validString(b.street,'Nama jalan',200),region=String(b.region||'').trim().slice(0,120),damage=validString(b.damage,'Jenis kerusakan',100),severity=b.severity;
   const lat=Number(b.latitude),lng=Number(b.longitude);if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat< -90||lat>90||lng< -180||lng>180)throw error(400,'Koordinat tidak valid');if(!inBatam(lat,lng))throw error(400,'Lokasi harus berada di area layanan Batam');if(!severities.includes(severity))throw error(400,'Tingkat kerusakan tidak valid');const note=String(b.note||'').trim();if(note.length>2000)throw error(400,'Catatan terlalu panjang');const image=fileFromDataUrl(b.image);
   try {
   db.exec('BEGIN IMMEDIATE');
   const r=db.prepare('INSERT INTO reports(user_id,street,region,latitude,longitude,damage,severity,note,image_name) VALUES(?,?,?,?,?,?,?,?,?)').run(u.id,street,region,lat,lng,damage,severity,note,image);
   db.prepare('INSERT INTO report_history(report_id,status) VALUES(?,?)').run(r.lastInsertRowid,'Laporan Dikirim');
   db.exec('COMMIT');
   return json(res,201,{report:publicReport(getReport(Number(r.lastInsertRowid)))},origin);
  } catch (e) { if(db.isTransaction)db.exec('ROLLBACK'); try{unlinkSync(path.join(uploadDir,image));}catch{} throw e; }
   } finally { activeReportUploads.delete(u.id); }
  }
  if(req.method==='GET'&&p==='/api/reports'){
   const u=auth(req),params=[],conds=[];if(u.role!=='admin'){conds.push('r.user_id=?');params.push(u.id);}else if(url.searchParams.get('mine')==='true'){conds.push('r.user_id=?');params.push(u.id);}
   if(url.searchParams.get('status')){conds.push('r.status=?');params.push(url.searchParams.get('status'));}if(url.searchParams.get('severity')){conds.push('r.severity=?');params.push(url.searchParams.get('severity'));}const search=url.searchParams.get('search');if(search){conds.push('(r.street LIKE ? OR r.region LIKE ?)');params.push(`%${search.slice(0,80)}%`,`%${search.slice(0,80)}%`);}
   const page=Math.max(1,Math.min(100000,Number(url.searchParams.get('page'))||1)),limit=Math.max(1,Math.min(100,Number(url.searchParams.get('limit'))||20)),where=conds.length?'WHERE '+conds.join(' AND '):'';
   const total=db.prepare(`SELECT count(*) total FROM reports r ${where}`).get(...params).total;
   const reports=db.prepare(`SELECT r.* FROM reports r ${where} ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...params,limit,(page-1)*limit).map(publicReport);return json(res,200,{reports,pagination:{page,limit,total,pages:Math.ceil(total/limit)}},origin);
  }
  if(req.method==='GET'&&p==='/api/map'){
   const reports=db.prepare("SELECT id,street,region,latitude,longitude,damage,severity,status,created_at FROM reports WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ? ORDER BY id DESC LIMIT 1000").all(BATAM_BOUNDS.south,BATAM_BOUNDS.north,BATAM_BOUNDS.west,BATAM_BOUNDS.east).map(r=>({...r,code:reportCode(r.id,r.created_at)}));return json(res,200,{reports},origin);
  }
  if(req.method==='GET'&&p==='/api/admin/stats'){
   auth(req,true);const total=db.prepare('SELECT count(*) n FROM reports').get().n;const byStatus=db.prepare('SELECT status,count(*) count FROM reports GROUP BY status').all();const bySeverity=db.prepare('SELECT severity,count(*) count FROM reports GROUP BY severity').all();return json(res,200,{total,byStatus,bySeverity},origin);
  }
  const detail=p.match(/^\/api\/reports\/(\d+)$/);
  if(detail&&req.method==='GET'){
   const u=auth(req),r=getReport(Number(detail[1]));if(u.role!=='admin'&&r.user_id!==u.id)throw error(403,'Tidak bisa membuka laporan pengguna lain');return json(res,200,{report:publicReport(r),history:history(r.id)},origin);
  }
  if(detail&&req.method==='PATCH'){
   auth(req,true);const r=getReport(Number(detail[1])),b=await body(req);if(!statuses.includes(b.status))throw error(400,'Status tidak valid');if(statuses.indexOf(b.status)<statuses.indexOf(r.status==='Analisis AI'?'Laporan Dikirim':r.status))throw error(400,'Status tidak boleh mundur');const note=String(b.admin_note||'').trim(),team=String(b.team||'').trim();if(note.length>2000||team.length>120)throw error(400,'Catatan atau tim terlalu panjang');db.exec('BEGIN IMMEDIATE');try {
    db.prepare("UPDATE reports SET status=?,admin_note=?,team=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(b.status,note,team,r.id);
    if(r.status!==b.status)db.prepare('INSERT INTO report_history(report_id,status,note) VALUES(?,?,?)').run(r.id,b.status,note);
    db.exec('COMMIT');
   } catch(e) {if(db.isTransaction)db.exec('ROLLBACK');throw e;}
   return json(res,200,{report:publicReport(getReport(r.id)),history:history(r.id)},origin);
  }
  throw error(404,'Endpoint tidak ditemukan');
 }catch(e){const status=e.status||500;if(status===500)console.error(e);if(status===429&&e.retryAfter)res.setHeader('Retry-After',String(e.retryAfter));json(res,status,{error:status===500?'Kesalahan internal server':e.message,...(status===429&&e.retryAfter?{retryAfter:e.retryAfter}:{})},origin);}
});
server.listen(PORT,()=>console.log(`Rata.in API berjalan pada http://localhost:${PORT}`));
