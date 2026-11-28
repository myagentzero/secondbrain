"""Score test.jsonl against a llama-server via /completion, constrained to the 3 labels. Runs on the Echo (stdlib only).
Usage: eval_server.py <test.jsonl> <url> <system-prompt-file>"""
import json, sys, time, urllib.request, collections
test_path, url, sysf = sys.argv[1:4]
SYSTEM = open(sysf).read().strip()
LABELS = ['admin', 'projects', 'people']
GRAMMAR = 'root ::= "admin" | "projects" | "people"'
def prompt(text):
    return f"<|im_start|>system\n{SYSTEM}<|im_end|>\n<|im_start|>user\n{text}<|im_end|>\n<|im_start|>assistant\n"
def ask(text):
    body = json.dumps({'prompt': prompt(text), 'n_predict': 3, 'temperature': 0, 'grammar': GRAMMAR, 'n_probs': 10, 'cache_prompt': True}).encode()
    r = json.load(urllib.request.urlopen(urllib.request.Request(url + '/completion', body, {'Content-Type': 'application/json'}), timeout=60))
    label = r['content'].strip()
    import math
    first = (r.get('completion_probabilities') or [{}])[0]
    lp = {t['token']: t['logprob'] for t in first.get('top_logprobs', [])}
    # Renormalise over the three labels only (the grammar allows nothing else)
    ex = {l: math.exp(lp[l]) for l in LABELS if l in lp}
    z = sum(ex.values()) or 1
    return label, ex.get(label, 0) / z, r.get('timings', {})
rows = [json.loads(l) for l in open(test_path)]
ok, conf_ok, n, times = 0, collections.Counter(), 0, []
cm = collections.Counter()
for d in rows:
    t0 = time.time(); lab, p, tm = ask(d['text']); times.append(time.time() - t0)
    n += 1; ok += lab == d['label']; cm[(d['label'], lab)] += 1
    for th in (0.6, 0.7, 0.8):
        if p is not None and p >= th:
            conf_ok[(th, 'kept')] += 1; conf_ok[(th, 'right')] += lab == d['label']
print(f'accuracy {ok}/{n} = {ok / n:.3f}')
print('confusion (true->pred):', {f'{a}->{b}': c for (a, b), c in sorted(cm.items())})
for th in (0.6, 0.7, 0.8):
    k = conf_ok[(th, 'kept')]; print(f'p>={th}: kept {k}/{n} acc {conf_ok[(th, "right")] / max(1, k):.3f}')
times.sort(); print(f'latency median {times[len(times) // 2]:.2f}s  max {times[-1]:.2f}s')
