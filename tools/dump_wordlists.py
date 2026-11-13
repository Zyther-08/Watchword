# Writes the word lists that tools/make_joined.js checks pack phrases against.
# Needs: pip install wordfreq. Usage: python3 tools/dump_wordlists.py OUT_DIR
import sys
from wordfreq import top_n_list
out = sys.argv[1]
LANGS = {'en': 200000, 'sv': 200000, 'de': 100000, 'fr': 100000, 'es': 100000, 'nl': 60000, 'da': 60000, 'nb': 60000}
with open(f'{out}/dictionary.txt', 'w', encoding='utf-8') as f:
    for lang, n in LANGS.items():
        f.write('\n'.join(top_n_list(lang, n)) + '\n')
with open(f'{out}/common.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(top_n_list('en', 12000) + top_n_list('sv', 6000)) + '\n')
print('word lists written')
