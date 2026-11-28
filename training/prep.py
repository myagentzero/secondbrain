"""Build train/test splits from the Notion export (stratified 80/20, deduplicated). Usage: prep.py <inbox.jsonl> <outdir>"""
import json, random, re, sys, collections
src, outdir = sys.argv[1:3]
rows = [json.loads(l) for l in open(src)]
seen, data = set(), []
for r in rows:
    t = re.sub(r'\s+', ' ', r['text']).strip()
    if r['filedTo'] not in ('people', 'projects', 'admin') or not t:
        continue
    k = t.lower()
    if k in seen:
        continue
    seen.add(k)
    data.append({'text': t, 'label': r['filedTo'], 'created': r['created'], 'source': r['createdBy']})
# Stratified 80/20 split, fixed seed
random.seed(42)
by = collections.defaultdict(list)
for d in data:
    by[d['label']].append(d)
train, test = [], []
for lab, ds in by.items():
    random.shuffle(ds)
    n = max(1, round(len(ds) * 0.2))
    test += ds[:n]; train += ds[n:]
for name, ds in (('train', train), ('test', test)):
    with open(f'{outdir}/{name}.jsonl', 'w') as f:
        for d in ds:
            f.write(json.dumps(d) + '\n')
print('unique', len(data), 'train', collections.Counter(d['label'] for d in train), 'test', collections.Counter(d['label'] for d in test))
