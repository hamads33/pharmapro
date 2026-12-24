"""Synthetic production-mode owner enrollment against a loopback-only TLS fixture."""
import base64
import hashlib
import hmac
import http.client
from http.cookies import SimpleCookie
import json
import secrets
import time


def enroll(x, i):
    email = f'fixture{i}@example.invalid'
    token = secrets.token_urlsafe(24)
    password = secrets.token_urlsafe(24) + '!5A'
    x.query(f'shop{i}', f"""
      DELETE FROM owner_sessions;
      INSERT INTO owner_tokens(token_hash,account_id,purpose,expires_at)
      SELECT sha256(convert_to('{token}','utf8')),id,'setup',now()+interval '10 minutes'
      FROM owner_accounts WHERE email='{email}';""")
    origin = f'https://127.0.0.1:{x.ports[i]}'
    csrf = ''
    cookie = ''

    def post(path, body):
        nonlocal cookie, csrf
        c = http.client.HTTPSConnection('127.0.0.1', x.ports[i], timeout=15, context=x.tls)
        try:
            headers = {'Origin':origin, 'Content-Type':'application/json',
                       'X-Requested-With':'pharmapro-dashboard','X-CSRF-Token':csrf}
            if cookie:
                headers['Cookie'] = 'pp_owner=' + cookie
            c.request('POST', '/owner/v1/auth/' + path, json.dumps(body), headers)
            r = c.getresponse()
            data = r.read()
            if r.status != 200:
                raise RuntimeError(f'{path} returned {r.status}')
            if r.getheader('Set-Cookie'):
                item = SimpleCookie(r.getheader('Set-Cookie'))['pp_owner']
                assert item['secure'] and item['httponly']
                cookie = item.value
            result = json.loads(data)
            csrf = result.get('csrfToken', csrf)
            return result
        finally:
            c.close()

    for _ in range(100):
        try:
            if x.request(i,'/health')[0] == 200:
                break
        except OSError:
            pass
        time.sleep(.15)
    post('password-token', dict(token=token,password=password))
    post('login', dict(email=email,password=password))
    secret = post('mfa/setup',dict(password=password))['secret']
    if time.time()%30 > 27:
        time.sleep(3)
    step = int(time.time()//30).to_bytes(8,'big')
    digest = hmac.new(base64.b32decode(secret), step, hashlib.sha1).digest()
    offset = digest[-1] & 15
    code = (int.from_bytes(digest[offset:offset+4],'big') & 0x7fffffff)%1000000
    assert post('mfa/enable',dict(code=f'{code:06}'))['recoveryCodes']
    assert cookie
    x.cookies[i] = cookie
    print(f'Store {i} HTTPS login and TOTP enrollment passed')
