"""Score a model on test.jsonl by comparing the probability of each label's tokens. Usage: evaluate.py <datadir> <model>"""
import json, sys, torch
from transformers import AutoTokenizer, AutoModelForCausalLM
from sklearn.metrics import classification_report, confusion_matrix
datadir, mdir = sys.argv[1:3]
meta = json.load(open(f'{mdir}/secondbrain.json'))
tok = AutoTokenizer.from_pretrained(mdir); model = AutoModelForCausalLM.from_pretrained(mdir).cuda().eval()
labels = meta['labels']
test = [json.loads(l) for l in open(f'{datadir}/test.jsonl')]
y, p, conf = [], [], []
for d in test:
    msgs = [{'role': 'system', 'content': meta['system']}, {'role': 'user', 'content': d['text']}]
    prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    scores = []
    for lab in labels:
        pi = tok(prompt, add_special_tokens=False)['input_ids']; ai = tok(lab, add_special_tokens=False)['input_ids']
        ids = torch.tensor([pi + ai]).cuda()
        with torch.no_grad():
            lp = torch.log_softmax(model(ids).logits[0, len(pi) - 1:-1], -1)
        scores.append(sum(lp[i, t].item() for i, t in enumerate(ai)))
    pr = torch.softmax(torch.tensor(scores), 0)
    y.append(d['label']); p.append(labels[int(pr.argmax())]); conf.append(float(pr.max()))
print(classification_report(y, p, digits=3, zero_division=0))
print('confusion (rows=true)', labels); print(confusion_matrix(y, p, labels=labels))
for th in (0.5, 0.6, 0.7, 0.8):
    keep = [(a, b) for a, b, c in zip(y, p, conf) if c >= th]
    acc = sum(a == b for a, b in keep) / max(1, len(keep))
    print(f'conf>={th}: kept {len(keep)}/{len(y)}  acc {acc:.3f}')
