import sys,re
for p in sys.argv[1:]:
    t=open(p,encoding='utf-8',errors='replace').read()
    t=re.sub(r'/\*.*?\*/','',t,flags=re.S)
    t=re.sub(r'^\s*(import|package) .*$','',t,flags=re.M)
    # drop trivial getters/setters
    t=re.sub(r'\n\s*public [\w<>\[\]]+ (get|set|is)\w*\([^)]*\)\s*\{[^{}]{0,120}\}','',t)
    t=re.sub(r'\n\s*\n+','\n',t)
    print('########',p.split('/src/')[-1]); print(t)
