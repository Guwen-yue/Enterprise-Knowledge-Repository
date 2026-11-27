const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('dotenv');
const { Client } = require('pg');

async function main() {
  const env = parse(readFileSync(resolve(__dirname, '../.env')));
  const client = new Client({ host: env.POSTGRES_HOST, port: Number(env.POSTGRES_PORT),
    user: env.POSTGRES_USER, password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB });
  await client.connect();
  try {
    const rows = (await client.query('SELECT id::text, embedding_model, embedding_vector::text, vector_dims(embedding_vector) AS dimensions FROM kh_rag_chunk WHERE embedding_vector IS NOT NULL')).rows;
    if (!rows.length) throw new Error('No indexed chunks available');
    const sample = rows[0];
    const expression = 'embedding_vector::vector(' + sample.dimensions + ')';
    const result = await client.query('EXPLAIN (ANALYZE, BUFFERS) SELECT id::text, 1 - (' + expression + ' <=> $3::vector) AS score ' +
      'FROM kh_rag_chunk WHERE id = ANY($1::bigint[]) AND embedding_model = $2 AND vector_dims(embedding_vector) = ' + sample.dimensions +
      ' ORDER BY ' + expression + ' <=> $3::vector ASC NULLS LAST LIMIT 30',
    [rows.map((row) => row.id), sample.embedding_model, sample.embedding_vector]);
    const plan = result.rows.map((row) => row['QUERY PLAN']).join('\n');
    console.log(plan.replace(/Filter:.*$/gm, 'Filter: <authorized IDs, model and dimension>')
      .replace(/Order By:.*$/gm, 'Order By: <cosine distance>'));
    if (!plan.includes('Index Scan using idx_kh_chunk_vec_')) process.exitCode = 1;
  } finally { await client.end(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
