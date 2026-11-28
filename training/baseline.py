"""TF-IDF + logistic regression baseline, for comparison with the fine-tuned model."""
import json, sys
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline, make_union
from sklearn.metrics import classification_report
d = sys.argv[1]
load = lambda n: [json.loads(l) for l in open(f'{d}/{n}.jsonl')]
tr, te = load('train'), load('test')
vec = make_union(TfidfVectorizer(ngram_range=(1, 2), sublinear_tf=True),
                 TfidfVectorizer(analyzer='char_wb', ngram_range=(2, 5), sublinear_tf=True))
clf = make_pipeline(vec, LogisticRegression(max_iter=2000, class_weight='balanced', C=10))
clf.fit([x['text'] for x in tr], [x['label'] for x in tr])
pred = clf.predict([x['text'] for x in te])
print(classification_report([x['label'] for x in te], pred, digits=3, zero_division=0))
