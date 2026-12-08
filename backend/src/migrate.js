import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import { q, pool, checkDatabase } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, 'migrations');

export async function runMigrations({ closePool = true } = {}) {
  await checkDatabase();

  const files = fs
    .readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of files) {
    await q(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  const isProduction = process.env.NODE_ENV === 'production';
  const adminUsername = (process.env.ADMIN_USERNAME || 'admin').trim();
  const adminPassword = process.env.ADMIN_PASSWORD;

  const existingAdmin = (await q(`select id from staff where role='admin' limit 1`)).rows[0];
  if (!existingAdmin) {
    const resolvedPassword = adminPassword || (isProduction ? '' : 'admin@123');
    if (!resolvedPassword || (isProduction && (resolvedPassword.length < 8 || resolvedPassword === 'admin@123'))) {
      throw new Error('ADMIN_PASSWORD must be set to a strong password (at least 8 characters, not admin@123) before initializing production.');
    }
    await q(
      `insert into staff(name,username,password_hash,role)
       values('Administrator',$1,$2,'admin')
       on conflict (username) do nothing`,
      [adminUsername, await bcrypt.hash(resolvedPassword, 10)]
    );
    console.log(`Initialized admin account: ${adminUsername}`);
  }

  console.log(`Applied ${files.length} migration file(s).`);

  if (closePool) {
    await pool.end();
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  runMigrations({ closePool: true }).catch(async (error) => {
    console.error(`Migration failed: ${error.message}`);
    await pool.end().catch(() => {});
    process.exit(1);
  });
}
