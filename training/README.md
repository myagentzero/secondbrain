# Training the local classifier

The Slack capture classifier is SmolLM2-135M-Instruct fine-tuned on your own Inbox Log, so
it answers `admin`, `projects` or `people` the way you filed things. It runs on the Echo Dot
under `llama-server` (Q8_0, 138 MiB), called by `src/llm/local.js`.

Retrain every few months as captures (and corrections) pile up. Training needs an NVIDIA GPU
with ~4 GB free; the 135M model trains in about a minute.

## Steps

Run from the repository root on the training machine.

```bash
# 1. Python environment (once)
python3 -m venv training/venv
training/venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cu128
training/venv/bin/pip install transformers accelerate scikit-learn sentencepiece safetensors numpy
git clone --depth 1 https://github.com/ggml-org/llama.cpp.git training/llama.cpp
training/venv/bin/pip install -e training/llama.cpp/gguf-py

# 2. Export the Inbox Log from Notion (uses credentials.json)
mkdir -p training/data
node training/export-notion.js . training/data/inbox.jsonl

# 3. Split, and measure: a TF-IDF baseline, then 5-fold cross-validation of the model
training/venv/bin/python -I training/prep.py training/data/inbox.jsonl training/data
training/venv/bin/python -I training/baseline.py training/data
training/venv/bin/python -I training/cv.py training/data HuggingFaceTB/SmolLM2-135M-Instruct 6
# Compare two versions of the same notes (e.g. before/after a cleanup), same folds:
# training/venv/bin/python -I training/cv_compare.py new.jsonl old.jsonl HuggingFaceTB/SmolLM2-135M-Instruct 6 7 11

# 4. Train on everything and convert to GGUF Q8_0
training/venv/bin/python -I training/train.py training/data HuggingFaceTB/SmolLM2-135M-Instruct training/ckpt-final 6 --all
training/venv/bin/python training/llama.cpp/convert_hf_to_gguf.py training/ckpt-final --outtype q8_0 --outfile training/secondbrain-135m-q8_0.gguf

# 5. Install on the Echo and restart the server
scp training/secondbrain-135m-q8_0.gguf echobrain:/tmp/
ssh echobrain 'sudo install -o llama-server -g llama-server -m 644 /tmp/secondbrain-135m-q8_0.gguf /var/lib/llama-server/models/ && sudo rc-service llama-server restart'
```

`training/secondbrain.json` holds the system prompt the model was trained with. If you change
it in `train.py`, change `SYSTEM_PROMPT` in `src/llm/local.js` to match, or the model sees a
prompt it was never trained on.

## Use Q8_0, not Q4_0

Q4_0 runs faster on the Echo but wrecks this model: on the same prompt, the PC's full-precision
model gives `admin` 99.8% and the Echo's Q4_0 63%, and held-out accuracy fell from 74% to 62%.
Q8_0 matches full precision to three decimals.

## Results

### 2026-11-28: 194 notes, Original Text rewritten by an LLM in Notion

The LLM rewrite shortened every note to a one-line action (median 71 characters, was 101) and
left the labels alone. Paired 5-fold cross-validation on the same notes and folds, two seeds
(`cv_compare.py`), 135M model:

| Trained on | Tested on cleaned text | Tested on raw text (as typed) |
|---|---|---|
| raw text | 69.2% | 68.1% |
| LLM-cleaned text | 67.4% | 65.3% |

The cleaned text did not help: it is 2-3 points worse, within the noise of 39-note folds but
consistently so. Short rewrites remove the cues that separated the categories (a note about a
person often became "Review X with Ketaki", indistinguishable from an admin task), and real
Slack captures are not LLM-rewritten, so a model trained on cleaned text sees a different style
in production. The deployed model is still trained on the cleaned data (as requested); the
previous model is kept on the Echo as `secondbrain-135m-q8_0.prev.gguf` to switch back.

### 2026-11-27: 193 notes, spelling corrected in Notion

| | Accuracy |
|---|---|
| TF-IDF + logistic regression, 5-fold CV | 70.5% |
| SmolLM2-135M fine-tuned, 5-fold CV | 67.9% |
| SmolLM2-360M fine-tuned, 5-fold CV | 68.9% |
| 135M Q8_0 on the Echo, 39 held-out notes | 74.4% (81.8% on the 85% it's ≥0.8 sure of) |

Most errors are `projects` filed as `admin`: "Follow up on X" is labelled both ways in the data
(24 admin, 7 projects). `people` has only 8 examples, too few to learn; the model rarely picks
it. More data, and consistent labels, will help more than a bigger model. Every one-word
correction you reply in Slack fixes the Inbox Log row, so it becomes training data next time.
