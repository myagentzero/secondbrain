"""5-fold cross-validation: fine-tune 135M per fold and compare with the TF-IDF baseline. Usage: cv.py <datadir> <base> <epochs>"""
import json, sys, os, subprocess, random, collections, shutil, tempfile
datadir, base, epochs = sys.argv[1], sys.argv[2], sys.argv[3]
here = os.path.dirname(os.path.abspath(__file__)); py = sys.executable  # train.py etc. live beside this file
data = [json.loads(l) for f in ('train', 'test') for l in open(f'{datadir}/{f}.jsonl')]
random.seed(7); by = collections.defaultdict(list)
for d in data: by[d['label']].append(d)
folds = [[] for _ in range(5)]
for lab, ds in by.items():
    random.shuffle(ds)
    for i, d in enumerate(ds): folds[i % 5].append(d)
tot_m, tot_b, n = 0, 0, 0
for k in range(5):
    tmp = tempfile.mkdtemp()
    for name, ds in (('train', [d for j, f in enumerate(folds) if j != k for d in f]), ('test', folds[k])):
        open(f'{tmp}/{name}.jsonl', 'w').write(''.join(json.dumps(d) + '\n' for d in ds))
    subprocess.run([py, '-I', f'{here}/train.py', tmp, base, f'{tmp}/m', epochs], check=True, capture_output=True)
    ev = subprocess.run([py, '-I', f'{here}/evaluate.py', tmp, f'{tmp}/m'], check=True, capture_output=True, text=True).stdout
    bl = subprocess.run([py, '-I', f'{here}/baseline.py', tmp], check=True, capture_output=True, text=True).stdout
    acc = lambda s: float([l for l in s.splitlines() if l.strip().startswith('accuracy')][0].split()[1])
    m, b = acc(ev), acc(bl); tot_m += m * len(folds[k]); tot_b += b * len(folds[k]); n += len(folds[k])
    print(f'fold {k + 1}: n={len(folds[k])} model {m:.3f} baseline {b:.3f}', flush=True)
    shutil.rmtree(tmp)
print(f'CV accuracy  model {tot_m / n:.3f}  baseline {tot_b / n:.3f}')
