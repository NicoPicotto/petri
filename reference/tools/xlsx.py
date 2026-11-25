import sys, zipfile, re, xml.etree.ElementTree as ET
ns={'m':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
z=zipfile.ZipFile(sys.argv[1])
ss=[]
if 'xl/sharedStrings.xml' in z.namelist():
    for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('m:si',ns):
        ss.append(''.join(t.text or '' for t in si.iter('{%s}t'%ns['m'])))
wb=ET.fromstring(z.read('xl/workbook.xml'))
names=[s.get('name') for s in wb.find('m:sheets',ns)]
for i,n in enumerate(names,1):
    p='xl/worksheets/sheet%d.xml'%i
    if p not in z.namelist(): continue
    print('=== SHEET',n)
    for row in ET.fromstring(z.read(p)).iter('{%s}row'%ns['m']):
        vals=[]
        for c in row.findall('m:c',ns):
            v=c.find('m:v',ns)
            if v is None: continue
            t=v.text
            if c.get('t')=='s': t=ss[int(t)]
            else:
                try: t='%.4g'%float(t)
                except: pass
            vals.append(c.get('r')+':'+t)
        if vals: print(' | '.join(vals))
