import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const email=process.argv[2]?.toLowerCase();if(!email){console.error('Penggunaan: node server/make-admin.js email@domain.com');process.exit(1);}
const db=new DatabaseSync(path.join(process.env.DATA_DIR||path.join(path.dirname(fileURLToPath(import.meta.url)),'data'),'ratain.sqlite'));
const result=db.prepare("UPDATE users SET role='admin' WHERE email=?").run(email);
if(!result.changes){console.error('Akun tidak ditemukan. Registrasi lebih dahulu.');process.exit(1);}
console.log('Role admin berhasil diberikan:',email);
