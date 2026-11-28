// Export the secondbrain Notion Inbox Log (plus each linked record's title) to JSONL for training.
// Usage: node export-notion.js <path-to-secondbrain> <out.jsonl>
const path = require('path');
const fs = require('fs');
const [repo, out] = process.argv.slice(2);
const { Client } = require(path.join(repo, 'node_modules/@notionhq/client'));
const creds = JSON.parse(fs.readFileSync(path.join(repo, 'credentials.json'), 'utf8'));
const notion = new Client({ auth: creds.notion.token });
const db = creds.notion.databases;

const text = (p) => (p?.title || p?.rich_text || []).map(t => t.plain_text).join('');

const all = async (database_id) => {
  // @notionhq/client v5: databases have data sources
  const dbInfo = await notion.databases.retrieve({ database_id });
  const ds = dbInfo.data_sources?.[0]?.id;
  const rows = []; let cursor;
  do {
    const r = ds
      ? await notion.dataSources.query({ data_source_id: ds, start_cursor: cursor, page_size: 100 })
      : await notion.databases.query({ database_id, start_cursor: cursor, page_size: 100 });
    rows.push(...r.results); cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return rows;
};

(async () => {
  const inbox = await all(db.inboxLog);
  const w = fs.createWriteStream(out);
  for (const r of inbox) {
    const p = r.properties;
    w.write(JSON.stringify({
      id: r.id,
      text: text(p['Original Text']),
      filedTo: p['Filed-To']?.select?.name || null,
      destinationName: text(p['Destination Name']),
      status: p.Status?.select?.name || null,
      confidence: p.Confidence?.number ?? null,
      createdBy: p['Created by']?.select?.name || null,
      created: p.Created?.date?.start || r.created_time,
      recordId: text(p['Notion Record ID']) || null,
      inTrash: r.in_trash || false
    }) + '\n');
  }
  w.end();
  console.log(`exported ${inbox.length} inbox rows -> ${out}`);
})().catch(e => { console.error(e.message); process.exit(1); });
