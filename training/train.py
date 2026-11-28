"""Fine-tune SmolLM2 to answer one word (admin|projects|people) for a note.
Environment: BS (batch size, default 8) and ACCUM (gradient accumulation, default 1); use BS=4 ACCUM=2 for 360M on 12 GB.
Usage: train.py <datadir> <base-model> <outdir> [epochs] [--all]   (--all trains on train+test for the final model)"""
import json, sys, random, math, torch
from transformers import AutoTokenizer, AutoModelForCausalLM

datadir, base, outdir = sys.argv[1:4]
epochs = int(sys.argv[4]) if len(sys.argv) > 4 and sys.argv[4].isdigit() else 6
use_all = '--all' in sys.argv
SYSTEM = "Classify the note into one category. admin: a one-off task, errand, reminder, or meeting prep. projects: ongoing multi-step work. people: about a person or a conversation to have with them. Answer with one word: admin, projects, or people."

load = lambda n: [json.loads(l) for l in open(f'{datadir}/{n}.jsonl')]
train = load('train') + (load('test') if use_all else [])
# Oversample rare classes so each sits near the majority's count / 2
counts = {l: sum(d['label'] == l for d in train) for l in ('admin', 'projects', 'people')}
target = max(counts.values()) // 2
aug = []
for d in train:
    aug += [d] * max(1, round(target / counts[d['label']])) if counts[d['label']] < target else [d]

tok = AutoTokenizer.from_pretrained(base)
model = AutoModelForCausalLM.from_pretrained(base, dtype=torch.float32).cuda()
model.gradient_checkpointing_enable()
model.config.use_cache = False

def encode(text, label):
    msgs = [{'role': 'system', 'content': SYSTEM}, {'role': 'user', 'content': text}]
    prompt = tok.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    p = tok(prompt, add_special_tokens=False)['input_ids'][-384:]
    a = tok(label + tok.eos_token, add_special_tokens=False)['input_ids']
    return p + a, [-100] * len(p) + a

examples = [encode(d['text'], d['label']) for d in aug]
opt = torch.optim.AdamW(model.parameters(), lr=3e-5, weight_decay=0.01)
import os
bs = int(os.environ.get('BS', 8))
accum = int(os.environ.get('ACCUM', 1))
steps = epochs * math.ceil(len(examples) / (bs * accum))
sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1.0, (s + 1) / 20) * max(0.0, 1 - s / steps))
random.seed(0); torch.manual_seed(0)
model.train()
for ep in range(epochs):
    random.shuffle(examples); tot = 0
    for i in range(0, len(examples), bs):
        batch = examples[i:i + bs]; L = max(len(x) for x, _ in batch)
        ids = torch.tensor([x + [tok.pad_token_id or 0] * (L - len(x)) for x, _ in batch]).cuda()
        lab = torch.tensor([y + [-100] * (L - len(y)) for _, y in batch]).cuda()
        att = torch.tensor([[1] * len(x) + [0] * (L - len(x)) for x, _ in batch]).cuda()
        loss = model(input_ids=ids, attention_mask=att, labels=lab).loss
        (loss / accum).backward(); tot += loss.item() * len(batch)
        if (i // bs + 1) % accum == 0 or i + bs >= len(examples):
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step(); sched.step(); opt.zero_grad()
    print(f'epoch {ep + 1}: loss {tot / len(examples):.4f}', flush=True)
model.save_pretrained(outdir, safe_serialization=True); tok.save_pretrained(outdir)
json.dump({'system': SYSTEM, 'labels': ['admin', 'projects', 'people'], 'trained_on': len(train), 'all': use_all}, open(f'{outdir}/secondbrain.json', 'w'))
print('saved', outdir)
