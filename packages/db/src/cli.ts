import { connectDatabase, migrateDatabase } from './client';

async function main() {
  const command = process.argv[2];
  if (command !== 'migrate') throw new Error('Uso: cli.ts migrate');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('Defina DATABASE_URL (veja .env.example).');
  const { db, close } = connectDatabase(url, 1);
  try {
    await migrateDatabase(db);
    console.log('Migrações aplicadas.');
  } finally {
    await close();
  }
}

main().catch((error: Error) => {
  console.error(`Falha ao migrar: ${error.message}`);
  process.exitCode = 1;
});
