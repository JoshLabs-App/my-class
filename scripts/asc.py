import jwt,time,sys,json,urllib.request,os,glob
k=os.path.expanduser('~/.private_keys/AuthKey_9HDA27WY8C.p8')
tok=jwt.encode({'iss':'a56f0624-e4a4-438d-be5d-92403dd9969b','iat':int(time.time()),'exp':int(time.time())+1100,'aud':'appstoreconnect-v1'},open(k).read(),algorithm='ES256',headers={'kid':'9HDA27WY8C','typ':'JWT'})
m,p=sys.argv[1],sys.argv[2]; body=sys.argv[3].encode() if len(sys.argv)>3 else None
r=urllib.request.Request('https://api.appstoreconnect.apple.com'+p,data=body,method=m,headers={'Authorization':'Bearer '+tok,'Content-Type':'application/json'})
try:
  with urllib.request.urlopen(r) as f: d=f.read(); print(d.decode() if d else f.status)
except urllib.error.HTTPError as e: print('HTTP',e.code,e.read().decode()[:2000])
