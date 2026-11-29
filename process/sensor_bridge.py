"""Persistent Node JSONL client and lossless cookie scope helpers. No HTTP here."""
import json
import queue
import subprocess
import threading
import time
from http.cookiejar import Cookie
from pathlib import Path
from requests.cookies import RequestsCookieJar, extract_cookies_to_jar
import os

MAX_LINE = 8 * 1024 * 1024

class BridgeError(RuntimeError):
    pass

def cookie_records(jar):
    result=[]
    for c in jar:
        if c.is_expired():
            continue
        rest={k.lower():v for k,v in c._rest.items()}
        result.append(dict(name=c.name,value=c.value,domain=c.domain.lstrip('.'),path=c.path or '/',
                           hostOnly=not c.domain_specified,secure=bool(c.secure),expires=c.expires,
                           httpOnly='httponly' in rest and rest['httponly'] is not False,
                           sameSite=str(rest['samesite']).lower() if rest.get('samesite') else None))
    return result

def records_to_jar(records):
    jar=RequestsCookieJar()
    for r in records:
        expiry=r.get('expires')
        if expiry is not None and expiry <= time.time():
            continue
        domain=str(r['domain']).lstrip('.')
        if not domain:
            raise BridgeError('Cookie domain is required')
        host_only=r.get('hostOnly',True)
        domain=domain if host_only else '.'+domain
        rest={}
        if r.get('httpOnly'):
            rest['HttpOnly']=None
        if r.get('sameSite'):
            rest['SameSite']=r['sameSite']
        jar.set_cookie(Cookie(0,r['name'],r['value'],None,False,domain,not host_only,not host_only,
                              r.get('path') or '/',True,bool(r.get('secure')),expiry,
                              expiry is None,None,None,rest,False))
    return jar

def update_cookie_jar(jar,response):
    """Use original response headers; requests_go's simplified cookie list loses semantics."""
    for item in [*getattr(response,'history',[]),response]:
        raw=getattr(item,'raw',None)
        if raw is None or getattr(raw,'_original_response',None) is None:
            raise BridgeError('Raw response headers are required for Cookie extraction')
        extract_cookies_to_jar(jar,item.request,raw)
    jar.clear_expired_cookies()

def response_message(response):
    batches=[]
    for item in [*getattr(response,'history',[]),response]:
        headers=getattr(getattr(item,'raw',None),'headers',None)
        if headers is not None and hasattr(headers,'getlist'):
            values=headers.getlist('Set-Cookie')
        elif headers is not None and hasattr(headers,'get_all'):
            values=headers.get_all('Set-Cookie') or []
        elif any(k.lower()=='set-cookie' for k in item.headers):
            raise BridgeError('Repeated Set-Cookie headers are unavailable; do not split on commas')
        else:
            values=[]
        batches.append(dict(url=item.url,setCookies=list(values)))
    return dict(status=response.status_code,statusText=getattr(response,'reason','') or '',
                body=response.text,url=response.url,
                headers=[[k,v] for k,v in response.headers.items() if k.lower() not in ('set-cookie','set-cookie2')],
                cookieBatches=batches)

class NodeSensorBridge:
    def __init__(self,node,controller,target,document_url,cookies,expected=4,timeout=60,max_requests=None):
        if expected is not None and (type(expected) is not int or not 1 <= expected <= 100):
            raise ValueError('expected must be None or an integer between 1 and 100')
        if max_requests is None:
            max_requests = expected if expected is not None else 8
        if type(max_requests) is not int or not 1 <= max_requests <= 100:
            raise ValueError('max_requests must be an integer between 1 and 100')
        if expected is not None and max_requests != expected:
            raise ValueError('strict expected mode requires max_requests == expected')
        self.expected=expected
        self.max_requests=max_requests
        self.timeout=timeout
        self._messages=queue.Queue()
        self._closed=False
        node_env = os.environ.copy()

        node_env.update({
            "LANG": "zh_CN.UTF-8",
            "LC_ALL": "zh_CN.UTF-8",
            "TZ": "Asia/Shanghai",
        })

        self.process = subprocess.Popen(
            [str(node), "--no-warnings", str(controller), str(target)],
            cwd=str(Path(target).resolve().parent),
            env=node_env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        self._reader=threading.Thread(target=self._read,daemon=True)
        self._drainer=threading.Thread(target=self._drain_errors,daemon=True)
        self._reader.start();self._drainer.start()
        try:
            self._write(dict(type='init',protocol=1,documentUrl=document_url,cookies=cookies,
                             expected=expected,maxRequests=max_requests,timeoutMs=int(timeout*1000)))
        except BaseException:
            self.close();raise

    def _read(self):
        try:
            while True:
                raw=self.process.stdout.readline(MAX_LINE+1)
                if not raw:
                    break
                if len(raw)>MAX_LINE or not raw.endswith(b'\n'):
                    raise BridgeError('Invalid or oversized Node frame')
                value=json.loads(raw)
                if not isinstance(value,dict):
                    raise BridgeError('Node frame must be an object')
                self._messages.put(value)
        except Exception:
            self._messages.put(dict(type='error',code='PROTOCOL_READ_ERROR'))
        finally:
            self._messages.put(dict(type='eof'))

    def _drain_errors(self):
        # Drain continuously to avoid pipe deadlock; do not retain credentials in logs.
        while self.process.stderr.read(4096):
            pass

    def _write(self,message):
        raw=(json.dumps(message,ensure_ascii=False,separators=(',',':'),allow_nan=False)+'\n').encode()
        if len(raw)>MAX_LINE:
            raise BridgeError('Outgoing frame too large')
        try:
            self.process.stdin.write(raw)
            self.process.stdin.flush()
        except (BrokenPipeError,OSError,ValueError) as e:
            raise BridgeError('Node input pipe closed') from e

    def run(self,exchange):
        count=0
        ready=False
        while True:
            try:
                item=self._messages.get(timeout=self.timeout+2)
            except queue.Empty:
                raise BridgeError('Timed out waiting for Node') from None
            kind=item.get('type')
            if kind=='ready':
                if ready or item.get('pid')!=self.process.pid:
                    raise BridgeError('Unexpected Node initialization')
                ready=True
            elif kind=='request':
                if not ready or item.get('seq')!=count+1 or count>=self.max_requests:
                    raise BridgeError('Node request sequence mismatch')
                if item.get('cookieRevision')!=count or item.get('pid')!=self.process.pid:
                    raise BridgeError('Node Cookie revision/process mismatch')
                count+=1
                response=exchange(item)  # Caller sets an explicit HTTP timeout.
                if self.process.poll() is not None:
                    raise BridgeError('Node exited during HTTP request')
                self._write({**response,'type':'response','seq':count})
            elif kind=='done':
                if (count < 1 or count > self.max_requests or item.get('count')!=count or
                        item.get('cookieRevision')!=count or
                        (self.expected is not None and count!=self.expected)):
                    raise BridgeError('Node finished with incomplete state')
                try:
                    status=self.process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    raise BridgeError('Node did not exit after done') from None
                if status:
                    raise BridgeError('Node exited unsuccessfully')
                return item
            elif kind=='error':
                code=item.get('code','UNKNOWN')
                raise BridgeError('Node bridge failed: '+str(code)[:80])
            else:
                raise BridgeError('Node closed before completion')

    def close(self):
        if self._closed:
            return
        self._closed=True
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill();self.process.wait(timeout=3)
        for stream in [self.process.stdin,self.process.stdout,self.process.stderr]:
            if stream:
                stream.close()
        self._reader.join(timeout=1);self._drainer.join(timeout=1)

    def __enter__(self): return self
    def __exit__(self,*exc): self.close()
