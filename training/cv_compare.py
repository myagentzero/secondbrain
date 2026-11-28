"""Paired CV: the same notes, same folds, trained on cleaned vs. raw text; each fold scored on
cleaned test text AND on the raw text (what a Slack capture looks like before cleanup).
Usage: cv_compare.py <cleaned.jsonl> <raw.jsonl> <base> <epochs> [seed...]"""
import json, sys, os, subprocess, random, collections, shutil, tempfile
clean_p, raw_p, base, epochs = sys.argv[1:5]; seeds = [int(s) for s in sys.argv[5:]] or [7]
here = os.path.dirname(os.path.abspath(__file__)); py = sys.executable
load = lambda p: {r['id']: r for r in (json.loads(l) for l in open(p))}
clean, raw = load(clean_p), load(raw_p)
ids = [i for i in clean if i in raw and clean[i]['filedTo'] in ('admin', 'projects', 'people')]
acc = lambda s: float([l for l in s.splitlines() if l.strip().startswith('accuracy')][0].split()[1])
def run(train, test, tmp):
    for name, rows in (('train', train), ('test', test)):
        open(f'{tmp}/{name}.jsonl', 'w').write(''.join(json.dumps({'text': r['text'], 'label': r['filedTo']}) + '\n' for r in rows))
    ev = subprocess.run([py, '-I', f'{here}/evaluate.py', tmp, f'{tmp}/m'], check=True, capture_output=True, text=True).stdout
    return acc(ev)
tot = collections.defaultdict(float); n = 0
for seed in seeds:
    random.seed(seed); by = collections.defaultdict(list)
    for i in ids: by[clean[i]['filedTo']].append(i)
    folds = [[] for _ in range(5)]
    for lab, xs in by.items():
        random.shuffle(xs)
        for k, i in enumerate(xs): folds[k % 5].append(i)
    for k in range(5):
        tr = [i for j, f in enumerate(folds) if j != k for i in f]; te = folds[k]
        for train_name, train_src in (('clean', clean), ('raw', raw)):
            tmp = tempfile.mkdtemp()
            open(f'{tmp}/train.jsonl', 'w').write(''.join(json.dumps({'text': train_src[i]['text'], 'label': clean[i]['filedTo']}) + '\n' for i in tr))
            open(f'{tmp}/test.jsonl', 'w').write('')
            subprocess.run([py, '-I', f'{here}/train.py', tmp, base, f'{tmp}/m', epochs], check=True, capture_output=True)
            for test_name, test_src in (('clean', clean), ('raw', raw)):
                a = run([train_src[i] for i in tr], [test_src[i] for i in te], tmp)
                tot[(train_name, test_name)] += a * len(te)
            shutil.rmtree(tmp)
        n += len(te)
        print(f'seed {seed} fold {k + 1} done', flush=True)
for (tr, te), v in sorted(tot.items()):
    print(f'train on {tr:5s} text, test on {te:5s} text: {v / n:.3f}')
