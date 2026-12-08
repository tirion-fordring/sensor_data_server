import os
import time
from requests.cookies import RequestsCookieJar
from urllib.parse import urldefrag, urlsplit
from middleware.mq import MouseTraceQueue
from sympy.strategies.core import switch

from process.sensor_bridge import (
    NodeSensorBridge, BridgeError, cookie_records,
    records_to_jar, update_cookie_jar, response_message,
)

from process.generate_mouse_trace import generate_trace
import requests_go
from requests_go.tls_config import TLSConfig
from lxml import etree
import subprocess
from time import sleep
from pathlib import Path

import json
import re

NODE = "/Users/mitty/.nvm/versions/node/v17.9.1/bin/node"
TRACE_NODE = "/Users/mitty/.nvm/versions/node/v24.22.1/bin/node"

GENERATOR = (
    "/Users/mitty/workplace/PyCharmMiscProject/"
    "sensor_data_server/config/mouse_trace_generate/mousemove_new.js"
)

NODE_MODULES = "/Users/mitty/workplace/Frontend/sensor/node_modules"

TMP_JS_PATH = Path(__file__).resolve().with_name("tmp.js")
SOURCE_CODE_DIR = Path('/Users/mitty/workplace/Frontend/sensor/sensor_data/source_code')
# USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36"
# SEC_CH_UA = '"Not:A-Brand";v="99", "Google Chrome";v="145", "Chromium";v="145"'
USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
SEC_CH_UA = '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"'
def extract_verify_params(html):
    token = re.search(
        r'xhr\.send\(\s*JSON\.stringify\(\s*\{\s*"bm-verify"\s*:\s*"([^"]+)"',
        html
    )
    base = re.search(r'\bvar\s+i\s*=\s*(\d+)', html)
    parts = re.search(
        r'Number\(\s*"(\d+)"\s*\+\s*"(\d+)"\s*\)',
        html
    )

    if not all((token, base, parts)):
        raise ValueError("HTML 中未找到完整的验证参数")

    return {
        "bm-verify": token.group(1),
        # 两段数字先拼接，再转成整数并加上 i
        "pow": int(base.group(1)) + int(parts.group(1) + parts.group(2)),
    }


tc = {
  "donate": "Please consider donating to keep this API running. Visit https://tls.peet.ws",
  "ip": "188.253.127.228:30074",
  "http_version": "h2",
  "method": "GET",
  "user_agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
  "tls": {
    "ciphers": [
      "TLS_GREASE (0x5A5A)",
      "TLS_AES_128_GCM_SHA256",
      "TLS_AES_256_GCM_SHA384",
      "TLS_CHACHA20_POLY1305_SHA256",
      "TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256",
      "TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256",
      "TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384",
      "TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384",
      "TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256",
      "TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305_SHA256",
      "TLS_ECDHE_RSA_WITH_AES_128_CBC_SHA",
      "TLS_ECDHE_RSA_WITH_AES_256_CBC_SHA",
      "TLS_RSA_WITH_AES_128_GCM_SHA256",
      "TLS_RSA_WITH_AES_256_GCM_SHA384",
      "TLS_RSA_WITH_AES_128_CBC_SHA",
      "TLS_RSA_WITH_AES_256_CBC_SHA"
    ],
    "extensions": [
      {
        "name": "TLS_GREASE (0x5a5a)"
      },
      {
        "name": "extensionRenegotiationInfo (boringssl) (65281)",
        "data": "00"
      },
      {
        "name": "session_ticket (35)",
        "data": ""
      },
      {
        "name": "extensionEncryptedClientHello (boringssl) (65037)",
        "data": "0000010001000020ad9b73fb16262de9a36175ed50642ed2002b4a8675dcf73199bd0af76462715700d0850dc94ebbe8dd659e44199a272f7f96dbf2d18f43701f3bb7792a9ab72aec569c13969572abe4538730cd2b838439096399dda9724f2fca6aaa51bf4c09dd83a8134d29c6e9a52b070939cd542f4ee6b326b147cbabcee578823bf10699d3d634abd98c4c6cdc54e343581a6e039517ce5ced9777e0c437bfe7e56e923f7c162858da2c6fd54b04822e862bf24b1748b8edadc74ce3ce3e796a40f78afc7130d840d4e9e58d19f1b0cd6466131550014ea4293201bba12e76ac6476ca009d7f3cc13c974be7d50fd08a5533a6215a49"
      },
      {
        "name": "compress_certificate (27)",
        "algorithms": [
          "brotli (2)"
        ]
      },
      {
        "name": "application_settings (17613)",
        "protocols": [
          "h2"
        ]
      },
      {
        "name": "status_request (5)",
        "status_request": {
          "certificate_status_type": "OSCP (1)",
          "responder_id_list_length": 0,
          "request_extensions_length": 0
        }
      },
      {
        "name": "application_layer_protocol_negotiation (16)",
        "protocols": [
          "h2",
          "http/1.1"
        ]
      },
      {
        "name": "key_share (51)",
        "shared_keys": [
          {
            "TLS_GREASE (0x4a4a)": "00"
          },
          {
            "X25519MLKEM768 (4588)": "db0609fca320f72cb893e236560b69d1308dc5fb791d00a1cdb087dfb7cc73bcb2b7ba7474923f768c463b0b13f9d41b9b629e256b8b9e257dbac126bd17a68bf1c37ab2a63f132fc2aa51d6f22304663c2371c1e77456cd50b80f2278f5d64cde51417a441dce40423dd6751ec5348621c29120aee6a0916a6a38a54b6bb848b706c863ab23a05c37b32da4a0adc6c8d8369f12a595fd6a818bb1151e3b5273589acdf465c9e64fafd29737064562011316611efea0365c7440a8003632e75e1b69c5c9287868b11549493e11e98561b68809b1233b48b205eb443c280feb715aed9b9e8a99992644c3730ab3de2b0119757f0dcb0125301dfab3269de809a62431d974a90c3c81fde673d2fc300a566f793a5c2850611d41b68863c8c6765a52a40ae9d473ca05999c09b4a606cde4873110402654f8cbdfab984857abb9d977a2549cec70552ae422d2c456e1b91674a12d5f6693a0b39f518a7f24880eb9208e05e051c95cc0335050b0f1683e5437cfb56049893dba0c6da3593d45440b3bc47af259b70ac9751beb188220a2885b0c012648b2c0843977a56e7420604569f869ab79212182f52e5820a655794559731a1d587c3b799d9d9b1daf2539751964a3aa9f59596ee6013f1d92799c6c0fd6390fa40c9d4bfba5b5072659c985eee502ee07987cd57d5b11014efaa5f68b4dd3b7a56e311e12163f87a2523fa93c332a098541c309eccbef4b7d74bbccb87b06dac410759888879bcfde561041e20ed8a0a1852727c2e25223b007fdd6281c482169a63da236b8ad83c3bd5612cd18b2d2a4c296a3c839021ee1315848431de977c8f6404facd2c49274034b90c71d5a5143ba67484269f9d43933cb977a9a8593b494a7b084da00753f7bbb61c352b5a7892e5b4afbd01ebef90c967c641caa2e152a06fb94aa2bb19b3200a1d80ca1198ba67b536f4aa164391868a478471060ad14844655547a8c831b8371cc4064b2a6c71aa59618824c8c8a7ab3e2f22f49b9c4aff714d6499784931caf5aa8486c3fc5459907e6a49ad21e87668c6965ca6914386d69c1ba280414e90a62425ff29b7d64699f21d921c5f780f2c656d97c08496cc8b3207fff844c004908c0743b7ad9041ad13bbe993d27169157d61337c45cb79b80565381cba615d1f41795706245e37f39b5215abaa4c4ac537bdb6648b2987a51ce56eb985cd9cafeb8cdc6fb902a37493db90a06bc264d4c2cdd09b9ac22b15ab08d1c916cff42636347876ba704597b5a5411b146d11f5e1ba53ae80f00b82e2fa23823f45c4efab990d82ed29c659b898cc633b58ed3931bc2ba03b385d4a0480bf13bb1aa8f710440067a66869a68c8c53a1b7183c75662e40b95e272b6da8399be0c6f048c0fd9bb01c170cf9e32c5a9e50ff2ec586ed79492d7b373d6a328728089a4a620403c902961f92851da07cac5b805acb70b30698d6cb6569848ac2901000fb65316c912b923c8bdc1a8f732060c0245e3848403c46d7acbcd9642976f42c6ff0c2d36989a4b097230e079c646632fe146d45316302531a23ca7f7975d938667cff603db8178cb3190ef6719bc49bcce8a9fde5b6453e671991691acb09734d72adff558e205d424a61f0ed9d254d2e4248a7c601f80c06ed54806f1af314cab2968525b7edaa0c7359bd438cae03ef009e9f27c9fc51d967d1e3ef1510ecaaf6a"
          },
          {
            "X25519 (29)": "d85e86c09f3eb22045c85a31f250766bc6b9f95e0ac4c70eed07931ff1401447"
          }
        ]
      },
      {
        "name": "psk_key_exchange_modes (45)",
        "PSK_Key_Exchange_Mode": "PSK with (EC)DHE key establishment (psk_dhe_ke) (1)"
      },
      {
        "name": "extended_master_secret (23)",
        "master_secret_data": "",
        "extended_master_secret_data": ""
      },
      {
        "name": "signature_algorithms (13)",
        "signature_algorithms": [
          "0xdada",
          "0x904",
          "0x905",
          "0x906",
          "ecdsa_secp256r1_sha256",
          "rsa_pss_rsae_sha256",
          "rsa_pkcs1_sha256",
          "ecdsa_secp384r1_sha384",
          "rsa_pss_rsae_sha384",
          "rsa_pkcs1_sha384",
          "rsa_pss_rsae_sha512",
          "rsa_pkcs1_sha512"
        ]
      },
      {
        "name": "server_name (0)",
        "server_name": "tls.peet.ws"
      },
      {
        "name": "Unknown extension 51764",
        "data": "00b80582df1302010582df1302060582df13020d0582df13020e0582df13020f0582df1302120582df1302130582df13021408839a648c9b2d010708839a648c9b2d010808839a648c9b2d010908839a648c9b2d010a08839a648c9b2d010b08839a648c9b2d010c08839a648c9b2d010d08839a648c9b2d011208839a648c9b2d011304d679090104d679090404d679090504d679090604d679090704d679090804d679090a04d679090b04d679090c04d679090d04d679090f"
      },
      {
        "name": "supported_versions (43)",
        "versions": [
          "TLS_GREASE (0xdada)",
          "TLS 1.3",
          "TLS 1.2"
        ]
      },
      {
        "name": "signed_certificate_timestamp (18)"
      },
      {
        "name": "ec_point_formats (11)",
        "elliptic_curves_point_formats": [
          "0x00"
        ]
      },
      {
        "name": "supported_groups (10)",
        "supported_groups": [
          "TLS_GREASE (0x4a4a)",
          "X25519MLKEM768 (4588)",
          "X25519 (29)",
          "P-256 (23)",
          "P-384 (24)"
        ]
      },
      {
        "name": "TLS_GREASE (0x9a9a)"
      }
    ],
    "tls_version_record": "771",
    "tls_version_negotiated": "772",
    "ja3": "771,4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53,65281-35-65037-27-17613-5-16-51-45-23-13-0-51764-43-18-11-10,4588-29-23-24,0",
    "ja3_hash": "810df7ca95efda168bf671987328be55",
    "ja4": "t13d1517h2_8daaf6152771_cb7bf5808d99",
    "ja4_r": "t13d1517h2_002f,0035,009c,009d,1301,1302,1303,c013,c014,c02b,c02c,c02f,c030,cca8,cca9_0005,000a,000b,000d,0012,0017,001b,0023,002b,002d,0033,44cd,ca34,fe0d,ff01_0904,0905,0906,0403,0804,0401,0503,0805,0501,0806,0601",
    "peetprint": "GREASE-772-771|2-1.1|GREASE-4588-29-23-24|GREASE-2308-2309-2310-1027-2052-1025-1283-2053-1281-2054-1537|1|2|GREASE-4865-4866-4867-49195-49199-49196-49200-52393-52392-49171-49172-156-157-47-53|0-10-11-13-16-17613-18-23-27-35-43-45-5-51-51764-65037-65281-GREASE-GREASE",
    "peetprint_hash": "fc97c1cdfb1409c9a9326c1b726d1dee",
    "client_random": "3f9f1320c746560f2c0e387f073495e945aa10be35100cf7f06b78ab1bd5e5b2",
    "session_id": "3495dfdcad1767a43abb486521dd0b96ca419d26ba48ab3f64edc721b8176a99"
  },
  "http2": {
    "akamai_fingerprint": "1:65536;2:0;4:6291456;6:262144|15663105|0|m,a,s,p",
    "akamai_fingerprint_hash": "52d84b11737d980aef856699f885ca86",
    "sent_frames": [
      {
        "frame_type": "SETTINGS",
        "length": 24,
        "settings": [
          "HEADER_TABLE_SIZE = 65536",
          "ENABLE_PUSH = 0",
          "INITIAL_WINDOW_SIZE = 6291456",
          "MAX_HEADER_LIST_SIZE = 262144"
        ]
      },
      {
        "frame_type": "WINDOW_UPDATE",
        "length": 4,
        "increment": 15663105
      },
      {
        "frame_type": "HEADERS",
        "stream_id": 1,
        "length": 470,
        "headers": [
          ":method: GET",
          ":authority: tls.peet.ws",
          ":scheme: https",
          ":path: /api/all",
          "sec-ch-ua: \"Chromium\";v=\"158\", \"Not.A/Brand\";v=\"24\", \"Google Chrome\";v=\"158\"",
          "sec-ch-ua-mobile: ?0",
          "sec-ch-ua-platform: \"macOS\"",
          "upgrade-insecure-requests: 1",
          "user-agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
          "accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/jxl,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
          "sec-fetch-site: none",
          "sec-fetch-mode: navigate",
          "sec-fetch-user: ?1",
          "sec-fetch-dest: document",
          "accept-encoding: gzip, deflate, br, zstd",
          "accept-language: zh-CN,zh;q=0.9",
          "priority: u=0, i"
        ],
        "flags": [
          "EndStream (0x1)",
          "EndHeaders (0x4)",
          "Priority (0x20)"
        ],
        "priority": {
          "weight": 256,
          "depends_on": 0,
          "exclusive": 1
        }
      }
    ]
  },
  "tcpip": {
    "cap_length": 66,
    "dst_port": 443,
    "src_port": 30074,
    "ip": {
      "id": 11577,
      "ttl": 51,
      "ip_version": 4,
      "dst_ip": "205.185.123.167",
      "src_ip": "188.253.127.228"
    },
    "tcp": {
      "ack": 3885584388,
      "checksum": 7584,
      "seq": 956486105,
      "window": 148
    },
    "tcp_syn": {
      "ip_version": 4,
      "src_ip": "188.253.127.228",
      "dst_ip": "205.185.123.167",
      "src_port": 30074,
      "dst_port": 443,
      "ttl": 51,
      "ip_id": 11572,
      "df": True,
      "ecn": False,
      "window": 65535,
      "mss": 1400,
      "window_scale": 10,
      "sack_permitted": True,
      "timestamps": True,
      "options": [
        "mss",
        "sackOK",
        "timestamp",
        "nop",
        "wscale"
      ],
      "options_raw": "020405780402080a0872b60d000000000103030a",
      "option_order": "mss,sackOK,timestamp,nop,wscale",
      "payload_len": 0,
      "packet_len": 60
    },
    "p0f": "4:51+?:0:1400:65535,10:mss,sok,ts,nop,ws:df,id+:0"
  }
}
class Akamai:
    def run_sensor_exchange(self):
        node = '/Users/mitty/.nvm/versions/node/v17.9.1/bin/node'
        controller = '/Users/mitty/workplace/PyCharmMiscProject/sensor_data_server/config/js/sensor_bridge.cjs'
        def exchange(message):
            # 此桥只处理当前 sensor 端点，不默默转发额外目标。
            if (message['method'] != 'POST' or
                    urldefrag(message['url'])[0] != urldefrag(self.verify_url)[0]):
                raise BridgeError('Unexpected sensor request endpoint')
            payload = json.loads(message['body'])
            if not isinstance(payload.get('sensor_data'), str) or not payload['sensor_data']:
                raise BridgeError('Missing sensor_data')

            # 同步 JS 写入；保留 domain/path/expiry/HttpOnly，不压成普通 dict。
            self.cookies = records_to_jar(message['cookies'])
            headers = {
                'accept': '*/*',
                'accept-language': 'zh-CN,zh;q=0.9',
                'content-type': 'text/plain;charset=UTF-8',
                'origin': self.host.rstrip('/'),
                'priority': 'u=1, i',
                'referer': self.href,
                'sec-ch-ua': SEC_CH_UA,
                'sec-ch-ua-mobile': '?0',
                'sec-ch-ua-platform': '"macOS"',
                'sec-fetch-dest': 'empty',
                'sec-fetch-mode': 'cors',
                'sec-fetch-site': 'same-origin',
                'user-agent': USER_AGENT,
            }
            for name, value in message['headers'].items():
                key = name.lower()
                if key not in ('cookie', 'host', 'content-length', 'authorization', 'proxy-authorization'):
                    headers[key] = value
            # Cookie 头由 Node 按这个 URL 筛选；不依赖 requests 的宽松 host-only 策略。
            headers['cookie'] = message['cookieHeader']
            # Node 已确保初始化之后的鼠标请求距事件至少 100 ms。
            # 收到后直接发送，不再按包序号追加 sleep。
            response = requests_go.post(
                self.verify_url,
                headers=headers,
                cookies=self.cookies,
                data=message['body'].encode('utf-8'),
                tls_config=self.tls,
                timeout=20,
                allow_redirects=False,
            )
            self.update_cookies(response)
            print(f"sensor #{message['seq']}: HTTP {response.status_code}")
            print(f"sensor_data {message['body'].encode('utf-8')}")
            for k, v in response.cookies.items():
                if k == "_abck":
                    print(f"_abck {v}")
                    break
            return response_message(response)

        with NodeSensorBridge(
            node, controller, TMP_JS_PATH, self.href,
            cookie_records(self.cookies), expected=None, max_requests=8, timeout=60,
        ) as client:
            result = client.run(exchange)
            # 第四次响应以及尾部 JS 写入后的最终状态，用于后续请求。
            self.cookies = records_to_jar(result['cookies'])
    def __init__(self, queue: MouseTraceQueue):
        self.queue = queue
        self.tls = requests_go.tls_config.to_tls_config(tc)
        self.tls.pseudo_header_order = [
            ":method",
            ":authority",
            ":scheme",
            ":path",
        ]
        self.host = 'https://event.thaiticketmajor.com/'
        self.href = 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html'
        self.verify_url = ''
        self.sensor_data = ''
        self.sensor_data_list = []
        self.cookies = RequestsCookieJar()
        self.not_httponly_cookies = {}
        self.ttk = ""
        self.document_request()
        time.sleep(3)
        self.first_verify()
        time.sleep(4)
        self.run_sensor_exchange()


    def update_cookies(self, response):
        update_cookie_jar(self.cookies, response)

    def stringify_cookies(self):
        return '; '.join([f'{k}={v}' for k, v in self.cookies.items()])

    def document_request(self):
        """完成页面请求及现有验证步骤，只从最终登录页面提取字段。"""
        from urllib.parse import urljoin, urlsplit

        timeout = 20
        max_redirects = 6
        document_headers = {
            'accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
            'accept-language': 'zh-CN,zh;q=0.9',
            'priority': 'u=0, i',
            'referer': 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html',
            'sec-ch-ua': SEC_CH_UA,
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"macOS"',
            'sec-fetch-dest': 'document',
            'sec-fetch-mode': 'navigate',
            'sec-fetch-site': 'same-origin',
            'upgrade-insecure-requests': '1',
            'user-agent': USER_AGENT,
            # 'cookie': 'PHPSESSID=a512d351ec6eb311d832815e989b781e; __la=th; _gcl_au=1.1.2133995302.1794740192; _ga=GA1.1.1771142122.1794740193; _twpid=tw.1794740193767.139571022839019831; _clck=1y8ua8v%5E2%5Egb6%5E0%5E2510; _clsk=g8b32u%5E1794740196226%5E1%5E0%5Ei.clarity.ms%2Fcollect; _fbp=fb.1.1794740195326.41637945019787078.AQYAAQMC; ttm_lang_served=th; bm_sv=FCABB1B1F7B5CD368A547E0F32E27FAA~YAAQQqwtFxz+4MehAQAAqyja3gGesckxTgZGO0VHDeMz0hQ2ROqJVkmoYFo1RQn+yPWvD1Fmy/Ty+3YorYJONcvAbzBCdJVaWQux9wCEcnVIFED1eYHxurEo6OpUiEjZKS3LUb/YnhUnmISpO3NAZwI9cN5R2nknhjdl/LORrl1trDymDPJhniFUuze41XtyunFib+TYEqNHnSBbB5U2413zB+c7UficgVFMgn6YkfO5LmJYJrjIfAJJ2DqgBf1AL8WQGUfpVMw8CFFaRTxEpok=~1; _twsid=1794740193767-497753992.1.1794740201758; __gads=ID=cb6dbf0fe5cef673:T=1794740207:RT=1794740207:S=ALNI_MZ5OCjYc_SsXFEmppDXljIW_oDMeQ; __gpi=UID=000016365add1693:T=1794740207:RT=1794740207:S=ALNI_MaG0MMqILHk9w3KPUwXGXu_n6rKKQ; __eoi=ID=365b0386a95984f6:T=1794740207:RT=1794740207:S=AA-AfjbFQmXdZIU4X48bMT3pWPLw; _ga_VQH8622D4L=GS2.1.s1794740192$o1$g1$t1794740210$j42$l0$h0; ak_bmsc=D3904C98FCEC03AF6C8D54792F4610E0~000000000000000000000000000000~YAAQvVnIFy9y/9OhAQAAuUza3gEYxDYT5tiaOri7DQQdTIKY0QpgUiUW93O3Kb2EseeRzFA3J2OKkafx6qsvmr75nD+9Rc+EaEbRC5/BWYo2GpT2pU2Qs36b5uPmeayXpxsXWsP5U6oU+OhtxhBFYgacOgl1DZ71FG1+tHMzS4wuMpiKYHdTthrJ7oynbz8x9RcYuIy7Gd5lFvDq8AYhQwabBL6cItko1/OOblxQWPiCQBf/5aLQqfCUUiLyMJ1/EKeadtt/WDy//mqP2dwFP0M8t1nmbZfSvhqZWzlYBuT8aV7pbE+HOTRVUtW1m4aA4K56clUaTc9QYCa5rraaKNSqh0FjRsbG/3rwqEr4bjfD2BcybS9cDNRdY1QvbX/ElKDmwOPZeyA/nCuItYK1A/UE3mpK+q805vSFpy/c5omj9MAqzzJJzUcYCi+pOkzo+Wkmy9YSI53ZhHHH51+127ngwDfBkwPr7CGkZ0L0rueFAo3KpT831z+Cr/3x8mu45B2eK/yho3Y/7ZL4wK8wTqyXZJUNRO5vvuiOdEphbfReDPh9DI3KU4zh73XleXY9+xzAAntSCneQq0pQlxnGryXOIg==',
        }
        origin = urlsplit(self.href)

        def resolve_url(base_url, location):
            target = urljoin(base_url, location)
            parsed = urlsplit(target)
            origin_port = origin.port or (443 if origin.scheme == 'https' else 80)
            target_port = parsed.port or (443 if parsed.scheme == 'https' else 80)
            if (parsed.scheme, parsed.hostname, target_port) != (
                origin.scheme, origin.hostname, origin_port
            ) or parsed.username is not None or parsed.password is not None:
                raise RuntimeError('服务器返回的地址不是同源地址，已停止请求')
            return target

        def json_body(response):
            try:
                payload = response.json()
            except ValueError:
                return {}
            return payload if isinstance(payload, dict) else {}

        with requests_go.Session() as session:
            session.cookies.update(self.cookies)

            def request_page(method, url, headers, **kwargs):
                for redirect_count in range(max_redirects + 1):
                    response = session.request(
                        method, url, headers=headers, tls_config=self.tls,
                        timeout=timeout, allow_redirects=False, **kwargs,
                    )
                    # 清除字典恢复出的无域名旧值，避免同名 Cookie 更新后重复发送。
                    for cookie in response.cookies:
                        if cookie.domain:
                            try:
                                session.cookies.clear(domain='', path='/', name=cookie.name)
                            except KeyError:
                                pass
                    self.update_cookies(response)
                    status = response.status_code
                    location = None
                    json_location = False
                    if status in (301, 302, 303, 307, 308):
                        location = response.headers.get('Location')
                        if not location:
                            raise RuntimeError(f'HTTP {status} 跳转响应缺少 Location')
                    elif 200 <= status < 300 or status == 400:
                        location = json_body(response).get('location')
                        json_location = isinstance(location, str) and bool(location.strip())
                        if not json_location:
                            return response
                    else:
                        return response

                    if not isinstance(location, str) or not location.strip():
                        raise RuntimeError('服务器返回的跳转地址为空或格式不正确')
                    if redirect_count == max_redirects:
                        raise RuntimeError(f'跳转次数超过 {max_redirects}，请检查响应是否反复要求验证')
                    url = resolve_url(response.url, location)
                    # JSON location 表示下一步页面地址；HTTP 307/308 则保留原方法和请求体。
                    if json_location or status == 303 or (status in (301, 302) and method == 'POST'):
                        method = 'GET'
                        headers = document_headers.copy()
                        kwargs = {}
                    else:
                        # 原请求的 query 参数不应再次追加到 Location 指定的地址。
                        kwargs = {key: value for key, value in kwargs.items() if key != 'params'}

            response = request_page('GET', self.href, document_headers)
            response.raise_for_status()
            self.source = response.text
            html = etree.HTML(response.text)
            document_url = response.url
            document_headers['referer'] = document_url

            if html is None or not html.xpath('//*[@id="frm-signin-page"]'):
                try:
                    verify_params = extract_verify_params(response.text)
                except ValueError as exc:
                    raise RuntimeError('响应中既没有登录表单，也没有完整的验证参数') from exc
                verify_headers = {
                    'accept': '*/*',
                    'accept-language': 'zh-CN,zh;q=0.9',
                    'content-type': 'application/json',
                    'origin': 'https://event.thaiticketmajor.com',
                    'priority': 'u=0, i',
                    'referer': 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html',
                    'sec-ch-ua': SEC_CH_UA,
                    'sec-ch-ua-mobile': '?0',
                    'sec-ch-ua-platform': '"macOS"',
                    'sec-fetch-dest': 'empty',
                    'sec-fetch-mode': 'cors',
                    'sec-fetch-site': 'same-origin',
                    'user-agent': USER_AGENT,
                    # 'cookie': 'ak_bmsc=BB425F4C5A55ECEBC09B363ABE537C64~000000000000000000000000000000~YAAQ52QRAvItB9KhAQAAYObs3gGsJZpZJc5kkp3jPk3cWWCLauzoZeiQbs5rPVMK0whse0m2LYL0/XAaWjxtRQ9Xg9IjtGCAGyDCBJGkkO0OQrbd/OkdsjN8OA4wlzrF+GCIyX2Q/qeDqnZXJuZ/gINCza85W3Dty7XNSU9JNEs5GouPZ8LlRYQtbjY1YiDAJbkYv737GVFDvmI9txB+qseEdHiNzCpVfROGwH3GA4TOhlcmQzkm7pege7e+oSJdu8N7wyJAMTl9uXmnd+ZGxULyf3gKBOJ6vHfgefEL1uuql2QR9NnPgEDoaMS9fbuTi4y/kSXZvboCLhB/8uw8S27ptBGMD70yKpYzphz1UT53Dizo8XIlS9EzS3MhMutG9KfNXpuOfYjv5BzM18NrWoeGW2Bv0uc653K3frYPHGScGpk5hNQFfzKaYgSb9q3IWbdUoACOY5e+tqW3QF5n9MBZ9m3e',
                }
                response = request_page(
                    'POST', urljoin(document_url, '/_sec/verify'), verify_headers,
                    params={'provider': 'interstitial'}, json=verify_params,
                )
                response.raise_for_status()
                if json_body(response).get('success') is False:
                    raise RuntimeError('验证接口明确返回 success=false，已停止后续请求')
                html = etree.HTML(response.text)
                if html is None or not html.xpath('//*[@id="frm-signin-page"]'):
                    # 某些验证响应只返回 JSON 或空响应，需要重新获取页面。
                    response = request_page('GET', document_url, document_headers)
                    response.raise_for_status()
                    html = etree.HTML(response.text)

            forms = html.xpath('//*[@id="frm-signin-page"]') if html is not None else []
            if not forms:
                raise RuntimeError('验证后仍未取得登录表单，请检查验证响应和页面内容')
            ttk_values = forms[0].xpath('.//input[@name="ttk"]/@value')
            if not ttk_values:
                # 兼容原页面用第二个直接子 input 保存令牌的结构。
                ttk_values = forms[0].xpath('./input[2]/@value')
            if not ttk_values or not ttk_values[0].strip():
                raise RuntimeError('最终登录页面缺少有效的 ttk 字段')

            # 当前页面在 body 注入同步动态脚本，另一支附带 async/defer。
            # 按这些特征查找，避免脚本数量变化或误选普通 .js 库文件。
            script_xpath = getattr(self, 'verify_script_xpath', None)
            script_urls = []
            if script_xpath:
                sources = html.xpath(script_xpath)
                if not isinstance(sources, list) or any(not isinstance(src, str) for src in sources):
                    raise RuntimeError('verify_script_xpath 必须返回 script 的 src 属性列表')
                script_urls = [resolve_url(response.url, src.strip()) for src in sources if src.strip()]
            else:
                sources = html.xpath('//body//script[@src and not(@async) and not(@defer)]/@src')
                for src in sources:
                    if not src.strip():
                        continue
                    try:
                        candidate = resolve_url(response.url, src.strip())
                    except (RuntimeError, ValueError):
                        continue
                    if urlsplit(candidate).path.lower().endswith(('.js', '.mjs')):
                        continue
                    script_urls.append(candidate)
            script_urls = list(dict.fromkeys(script_urls))
            if not script_urls:
                raise RuntimeError('最终登录页面未找到验证脚本，请检查 verify_script_xpath')
            if len(script_urls) != 1:
                raise RuntimeError('页面匹配到多个同步动态脚本，请用 verify_script_xpath 精确指定')
            script_url = script_urls[0]

            self.href = response.url
            self.verify_url = script_url
            self.ttk = ttk_values[0]
            self.source = response.text
            self.href = response.url
            return response

    def first_verify(self):
        headers = {
            'accept': '*/*',
            'accept-language': 'zh-CN,zh;q=0.9',
            'priority': 'u=2',
            'referer': 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html',
            'sec-ch-ua': SEC_CH_UA,
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"macOS"',
            'sec-fetch-dest': 'script',
            'sec-fetch-mode': 'no-cors',
            'sec-fetch-site': 'same-origin',
            'user-agent': USER_AGENT,
            # 'cookie': 'HWWAFSESID=74e8b7c3ad9f3f7a5b; HWWAFSESTIME=1794741428924; PHPSESSID=54e45a23a190b18567d5a618ef144d2c; __la=th; ttm_lang_served=th; _abck=07B826FF219BE9AC2884851B4274AE77~-1~YAAQ52QRApAuB9KhAQAA+e/s3hB9q21+twczfrbPbFdc+m1zFb2pJypSwyM5BpOsov69c2RFgA6LhK64C5MxjokOIBmRKMxno339zK5s20mkOEDAWI4PmKApe7Rf7ZnkkPsZAhP4uL03Ym/6JcZbBcbeycyck9eEPwhY2dK7fTE64tcdjO/o/abKcUyMZ2uutQ8UfU0zMhTW4tztektj+o2promdrsgeouH+cnaZVfkxvVxerVCKf4gwN4Nwv5zuR+8jPC3eKC/UnrFte+Y/TQJ0ruLw3uO2xBQ1SNPgXlgpho0PjEsBTfcsui+UW8ipiWc0Ad5nO0ktRXVhF+x7lARCZ9P3eEQTWbN3vSUhkWrikq7uHfwknaos8qf70hRh4/ns13tehHwNwas2Lg0/VnRgjJiPobWaFZwd+97K4ifxmk0+qBjiXLk/fEVC8dqI61hShRtLQBxA2p8GrB+HN8K3R0YbNFZ9Pg==~-1~-1~-1~-1~-1; ak_bmsc=BB425F4C5A55ECEBC09B363ABE537C64~000000000000000000000000000000~YAAQ52QRApEuB9KhAQAA+e/s3gHsYVuz54q1PvdPlEFk220jXR8bGJrUKA0txD6NSJCIFgKYDWkQw6S0dduVsvmHW6eft+MEHRdC9JqB+UE/QU/6PMmHqYorwPGgcr/8l56T5igevWvVC2X8UOQ63IoNIPj16CI1Br7UfZNwm48J4wXMN5wu94raMuu74LbdRMEyy6Axn4rzBn7ZIxaPLobSIijWKZuhCZtLda0siYtkcoktDbDPTv1YdEyDWkJlJu42/GQMSpysho3QU4bcUeSax3E1eWHcMmHXckIotkZ+HEQToDQxwn0Vkv1qGBNNQhKECo7b9iWB8RxS8apWtW/d0yx6HhUsdo9co4K+Nd9qMQdnRM3/GbJ0Ygo2Wgyq7ZtQUE3ZbsbWWA5ZrCFUBxqMbKKgGq1FWyMXdTzHWnxVUg9FX+xoceDDqjWYfgZvu1uwQELwjz4+D2bBtdDKSTkvrqIp2TkmoqCWGM07BjTgkx+LqiNyb4Uu/9HeTeuBppzkAJRJqwEbcvdpJAlbz5s=; bm_mi=486F70791AC18E3C7FB75ABB54291C36~YAAQ52QRApIuB9KhAQAA+e/s3gErAvm9CnYAAsfGTFgDgpbPax+0laUoJmqRF96Sr4b5zuvT/uU6pPylOA0rFzns+pxwRqcOIojZM614nV+DzLHSMe3Hli/mQzVyquT0r46zqJU+dzDSGsoUgnBMAxwvlQo21r8zy/q+Jo+F3x6aRU6TvIojT1wGmGs2Ju4isVCc5YWCzeIBK9U/vaNvhjiyFDMrid3NPljWfOj0xgfDN7TnulcFOBlMfzSyXf76FGUgzysXlsp30S1nJgvM83w1q6vLTZuwsyMSDjXTCtH+vv92FUr9G6fgWpNPUruVytcqrzeIdowjagsGViTNt8a08Tv/wvbVbris510=~1; bm_sv=AFA1D907A8D87A9EBCF386EE50B791E2~YAAQ52QRApMuB9KhAQAA+e/s3gGATT8ing1DQDhhnEBYKu65a+7N2J781D3wyiyMeISACUr8iFBd5//U+4zHZZ+EaGvs+LQlpzo98i3CpRqUnaq9/N58bsp9HarSif5NojEurVuiegWHo3pmU7cq+1YD0SIsoDSp/SAz7nB1VfYX5nT++BQeO7CtJeODPs0W2Do6GGIbO9As44drJYGNPYeOFTHymkxEYf41r+MyQYUsDDaryt/sqbAreVZEgQ2a1iPPW7Ujr3j47C5SO9WEDT0=~1; bm_sz=CBCE0AA7147C37F21D725523D508C73C~YAAQ52QRApQuB9KhAQAA+e/s3gF56Nz4CY5ZkHuCToDMMoqhvWy5PpOJlXPMNaigkoIuwmPkYtHtsihtCEVE8Xe3V6Ld8FPAH4u79r0CcvHxYyZrSyXLwFpUrozuKEBaej0ujm3S9/n+iVkgLfceV6JQ2og0ng4mqX95A4kgXrgwPkf5plNVuJ8Flg9KeOWtSWURSiyH9TS+NXP+TspAIMlnpsslGSA9ChE5KH7mycMor4hperlCDjEI0IsAYeas0yY4jSXYm3VIbL/QwaRqqJXLiGxJleiUCNIEwDuglelehu7lF6lSXtnszd/EfTMzWwSFH0WEcdZsXp0JjTs7cR7Y2RGxtTENaGVJPYtwX5ut1DbpVLvYm2K62yCSeoO2dxhFujrrSmYBkZAiVSJwGsPvLKYLl8PvjzRyDUr4Vkhj~3225909~4473909',
        }
        response = requests_go.get(self.verify_url, headers=headers, cookies=self.cookies, tls_config=self.tls)
        print(f"sensor_data验证地址：{self.verify_url}")
        self.update_cookies(response)

        response.raise_for_status()
        script_name = urlsplit(self.verify_url).path.rsplit('/', 1)[-1]
        if script_name in ('', '.', '..'):
            raise ValueError('Script URL must have a valid final path component')
        if not script_name.lower().endswith('.js'):
            script_name += '.js'
        SOURCE_CODE_DIR.mkdir(parents=True, exist_ok=True)
        (SOURCE_CODE_DIR / script_name).write_text(response.text, encoding='utf-8')

        self.init_js(response.text)

    def two_verify(self, times):
        sensor = ""
        if times == 0:
            self.sensor_data = self.get_sensor_data()
            first, second, third, forth = self.sensor_data_list
            sensor = first
        else:
            sensor = self.sensor_data_list[times]
        sensor_body = json.dumps(sensor, ensure_ascii=False, separators=(",", ":"))
        print("sensor_data:", sensor_body)

        headers = {
            'accept': '*/*',
            'accept-language': 'zh-CN,zh;q=0.9',
            'content-type': 'text/plain;charset=UTF-8',
            'origin': 'https://event.thaiticketmajor.com',
            'priority': 'u=1, i',
            'referer': 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html',
            'sec-ch-ua': SEC_CH_UA,
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"macOS"',
            'sec-fetch-dest': 'empty',
            'sec-fetch-mode': 'cors',
            'sec-fetch-site': 'same-origin',
            'user-agent': USER_AGENT,
            # 'cookie': 'HWWAFSESID=74e8b7c3ad9f3f7a5b; HWWAFSESTIME=1794741428924; PHPSESSID=54e45a23a190b18567d5a618ef144d2c; __la=th; ttm_lang_served=th; bm_mi=486F70791AC18E3C7FB75ABB54291C36~YAAQ52QRApIuB9KhAQAA+e/s3gErAvm9CnYAAsfGTFgDgpbPax+0laUoJmqRF96Sr4b5zuvT/uU6pPylOA0rFzns+pxwRqcOIojZM614nV+DzLHSMe3Hli/mQzVyquT0r46zqJU+dzDSGsoUgnBMAxwvlQo21r8zy/q+Jo+F3x6aRU6TvIojT1wGmGs2Ju4isVCc5YWCzeIBK9U/vaNvhjiyFDMrid3NPljWfOj0xgfDN7TnulcFOBlMfzSyXf76FGUgzysXlsp30S1nJgvM83w1q6vLTZuwsyMSDjXTCtH+vv92FUr9G6fgWpNPUruVytcqrzeIdowjagsGViTNt8a08Tv/wvbVbris510=~1; bm_sv=AFA1D907A8D87A9EBCF386EE50B791E2~YAAQ52QRApMuB9KhAQAA+e/s3gGATT8ing1DQDhhnEBYKu65a+7N2J781D3wyiyMeISACUr8iFBd5//U+4zHZZ+EaGvs+LQlpzo98i3CpRqUnaq9/N58bsp9HarSif5NojEurVuiegWHo3pmU7cq+1YD0SIsoDSp/SAz7nB1VfYX5nT++BQeO7CtJeODPs0W2Do6GGIbO9As44drJYGNPYeOFTHymkxEYf41r+MyQYUsDDaryt/sqbAreVZEgQ2a1iPPW7Ujr3j47C5SO9WEDT0=~1; bm_sz=CBCE0AA7147C37F21D725523D508C73C~YAAQ52QRApQuB9KhAQAA+e/s3gF56Nz4CY5ZkHuCToDMMoqhvWy5PpOJlXPMNaigkoIuwmPkYtHtsihtCEVE8Xe3V6Ld8FPAH4u79r0CcvHxYyZrSyXLwFpUrozuKEBaej0ujm3S9/n+iVkgLfceV6JQ2og0ng4mqX95A4kgXrgwPkf5plNVuJ8Flg9KeOWtSWURSiyH9TS+NXP+TspAIMlnpsslGSA9ChE5KH7mycMor4hperlCDjEI0IsAYeas0yY4jSXYm3VIbL/QwaRqqJXLiGxJleiUCNIEwDuglelehu7lF6lSXtnszd/EfTMzWwSFH0WEcdZsXp0JjTs7cR7Y2RGxtTENaGVJPYtwX5ut1DbpVLvYm2K62yCSeoO2dxhFujrrSmYBkZAiVSJwGsPvLKYLl8PvjzRyDUr4Vkhj~3225909~4473909; _abck=07B826FF219BE9AC2884851B4274AE77~-1~YAAQ52QRAmQvB9KhAQAACf3s3hDEtxQsqmkDukLuja8lnhVLD9+crJA/mBt0S++LLef2djHmJiqGs3ODNE5O5fbyihBgk5NECDyE9UAFvDM9BTq+Q/Wrwz+ItDEZcsXqpClXRWVraIaxCkIO2287hSWv8rh86G1dUzzwQUeiC1jsR2WcERSSVubRUkBenb08lYLfNNWvNj6g6r9F+nRp7bP/isepgoNJ0YZzldrhU2do18L7zLIdrFLwIXrsjOvm4aEWQ9+lCcrv39tNA5y7DyTyua83Z7hArmgto7MZgmK8PTIKp7S3lznLa2u6WoayVnAZeDK1SlSoaiLQbDW5Q9TcGpuENUM8kQiFVjUevJiFYhYnN7u4tilVF8Uh5pI9TVmmeaOKXqxqcFoHkwo9hXv/KjFWMiR8zMYJN35k/0Cq0K28IaoTWEAN0TvZSyIi1oareX0ICWpkPu6dBur/bRq8Mm2SNtAM+icSS+Uls5/irdBOBL8CWhJr6cGXJcT9GE0XMcRX1AeN12HSQQpt01FWXou2iu3Bwr9CX8vEzqMfx8fOnJIn7jwipoKODBx2JSI=~-1~-1~-1~AAQAAAAG%2f%2f%2f%2f%2fzOcIEXjnPO2ECxL7KRlCh+Ov0k1bSLy%2f5enU9BVbdzzJDVApz9nV%2fI4PXw%2fP%2fKMEVzoM8YccJ3mB1+T5Zgibm%2fJo1pmu%2fRJEXEn~-1; _twpid=tw.1794741436173.690063358623934397; __gads=ID=a542b32dc4878ec3:T=1794741436:RT=1794741436:S=ALNI_Mast2LF47xDtHrYI72dpWdOItO9Kg; __gpi=UID=0000163657a2592a:T=1794741436:RT=1794741436:S=ALNI_MaBJiZ7v8R2gO3T57UK73mNQ817Vw; __eoi=ID=b3f74384e213619b:T=1794741436:RT=1794741436:S=AA-Afjb6Vlt4lPQOeZT6TRnx8OFf; _gcl_au=1.1.2012010573.1794741437; _twsid=1794741436173-303915718.1.1794741436575; ak_bmsc=284BA8B1BC74B554DB7A16F40CFE59E1~000000000000000000000000000000~YAAQ52QRAtcvB9KhAQAAjQLt3gEYzCqdG2XCQwyjslk4Txo9yEpF5x/GnjZ5bhMMe8U8iTZO6SCoqhjMsQynj94XLLYoz8bJjBv+Ar0jrVhE+Rn0+TbaKpSMEXDVz7ekifypcSkHJ1kX62RY9BokLPS34ZFJ3rdvsXa+Axqx7JLC23lTTtNuZKUR4xUs/luz7vfZ576cKS64nsWVovoHBEvHwETyM8evQB//9xaVDo9VGx12d4QzA6t0xBLUP6Gft9PLiF/X15yYzaoJnLcdOwr8a0VBll7i6Rr78Cs3MLrtCY/Rdl95JSD6hA9FmAziVUOZV0hLHPkSkt2jaIIKi7s+AA1LjG6S7CROFsGYzQ+GKeM+hxAlwn4ju3yzUIPmPNV7dDR/KSeOWAfe6XTLqndLt5dThHYSpUrctAQ99l/T4SLoP5g+9UosF9Dd1+ysCELf+rGELgXww4VrjiyDcKILGUwTuhWrd1NFI66ycthUEmHvpLWLGCHRePyYiLFSeO4RXZnFdCx0wH5mmtOHbYscKeDkG67jnIGapaODM/57khpu1zqfAZYwsq7J43DAjD0hmb77g6yXj6+QvfDWE1VyRp3Bj47zxjdjaUJx1Ta2Uu8Jhd9q0RSKpSRw',
        }
        response = requests_go.post(self.verify_url, headers=headers, cookies=self.cookies, data=sensor_body, tls_config=self.tls)
        self.update_cookies(response)
        print(self.cookies['_abck'])

    def init_js(self, js_code):
        template = Path('/Users/mitty/workplace/PyCharmMiscProject/sensor_data_server/config/js/temp_click.js').read_text(encoding='utf-8')
        # 生成轨迹
        # first, full = generate_trace(node=TRACE_NODE,node_modules=NODE_MODULES,generate=GENERATOR)
        # if first == '' or full == '':
        #     first, full = 'null', 'null'

        # 改用mq
        queue = self.queue
        item = queue.get()

        if item is None:
            first = "null"
            full = "null"
            print("轨迹队列为空")
        else:
            delivery_tag, trace = item
            first = trace["first"]
            full = trace["full"]
            # 成功后删除这条轨迹
            queue.ack(delivery_tag)

        print(f"鼠标轨迹生成完毕：\nfirst:{first}\nfull:{full}\n")
        js = (template
              .replace('占位符source', json.dumps(self.source, ensure_ascii=False))
              .replace('占位符js_code', js_code)
              .replace('占位符href', self.href)
              .replace('占位符js_file_url', self.verify_url)
              .replace('first鼠标轨迹', first)
              .replace('full鼠标轨迹', full))
        TMP_JS_PATH.write_text(js, encoding='utf-8')

    def get_sensor_data(self):
        node_env = os.environ.copy()

        node_env.update({
            "LANG": "zh_CN.UTF-8",
            "LC_ALL": "zh_CN.UTF-8",
            "TZ": "Asia/Shanghai",
        })
        result = subprocess.run(
            [
                NODE,
                "--no-warnings",
                str(TMP_JS_PATH),
            ],
            cwd=TMP_JS_PATH.parent,
            env=node_env,
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        if result.returncode:
            raise RuntimeError(
                f'Node 执行 {TMP_JS_PATH} 失败（退出码 {result.returncode}）\n'
                f'{result.stderr.rstrip()}'
            )
        entries = []
        for line in result.stdout.split('\n'):
            try:
                payload = json.loads(line)
            except json.JSONDecodeError:
                continue

            if isinstance(payload, dict):
                sensor_data = payload.get('sensor_data')
                if isinstance(sensor_data, str) and sensor_data:
                    entries.append((payload, line))

        if not entries:
            message = 'Node 没有输出有效的 sensor_data'
            if result.stderr.strip():
                message += f'\n{result.stderr.rstrip()}'
            raise RuntimeError(message)

        self.sensor_data_list = [payload for payload, _ in entries]
        # 请求体沿用单条 JSON，选取本次最后生成的一条。
        return entries[-1][1]

    # def sec_cpt(self, response):
    #     key = "e4a0d468-c148-47bc-b975-eaf19aa79e73"
    #
    #     # 1. 从 428 响应提取 challenge
    #     response_headers = {
    #         str(name).lower(): value
    #         for name, value in response.headers.items()
    #     }
    #
    #     challenge = response_headers.get("sec-cpt-challenge")
    #
    #     if not challenge:
    #         for name, value in response_headers.items():
    #             if (
    #                     name == "x-akamai-sitekey"
    #                     or (
    #                     name.startswith("sec-cpt")
    #                     and ("challenge" in name or name == "sec-cpt")
    #             )
    #             ):
    #                 challenge = value
    #                 break
    #
    #     try:
    #         response_json = response.json()
    #     except (TypeError, ValueError):
    #         response_json = None
    #
    #     if not challenge and isinstance(response_json, dict):
    #         for field in (
    #                 "challenge",
    #                 "sec_cpt_challenge",
    #                 "sec-cpt-challenge",
    #         ):
    #             value = response_json.get(field)
    #             if isinstance(value, str) and value.strip():
    #                 challenge = value.strip()
    #                 break
    #
    #     # 部分站点将整个 JSON/文本作为 challenge payload 返回
    #     if not challenge:
    #         challenge = str(getattr(response, "text", "")).strip()
    #
    #     if not challenge:
    #         raise RuntimeError("428 响应中没有 SecCPT challenge")
    #
    #     target_url = (
    #             getattr(response, "url", None)
    #             or "https://event.thaiticketmajor.com/inc/check_user_signin.php"
    #     )
    #
    #     api_headers = {
    #         "Content-Type": "application/json",
    #         "X-API-Key": key,
    #     }
    #
    #     # 2. 提交 MeshPrivacy 任务
    #     submit_response = requests.post(
    #         "https://api.meshprivacy.com/v1/tasks/submit",
    #         headers=api_headers,
    #         json={
    #             "service": "sec_cpt",
    #             "challenge": challenge,
    #             "url": target_url,
    #             "user_agent": USER_AGENT,
    #         },
    #         timeout=30,
    #     )
    #
    #     if not 200 <= submit_response.status_code < 300:
    #         raise RuntimeError(
    #             f"MeshPrivacy 提交失败："
    #             f"HTTP {submit_response.status_code} "
    #             f"{submit_response.text[:300]}"
    #         )
    #
    #     submit_result = submit_response.json()
    #     task_id = submit_result.get("task_id")
    #
    #     if not task_id:
    #         raise RuntimeError(
    #             f"MeshPrivacy 响应缺少 task_id：{submit_result}"
    #         )
    #
    #     # 3. 轮询任务结果
    #     deadline = time.monotonic() + 120
    #
    #     while True:
    #         result_response = requests.get(
    #             f"https://api.meshprivacy.com/v1/tasks/result/{task_id}",
    #             headers={"X-API-Key": key},
    #             timeout=30,
    #         )
    #
    #         if not 200 <= result_response.status_code < 300:
    #             raise RuntimeError(
    #                 f"MeshPrivacy 查询失败："
    #                 f"HTTP {result_response.status_code} "
    #                 f"{result_response.text[:300]}"
    #             )
    #
    #         result = result_response.json()
    #         status = str(result.get("status", "")).lower()
    #
    #         if result.get("cookies") or result.get("sec_cpt_token"):
    #             break
    #
    #         if status in {
    #             "failed",
    #             "error",
    #             "cancelled",
    #             "canceled",
    #             "expired",
    #         }:
    #             message = (
    #                     result.get("error")
    #                     or result.get("message")
    #                     or status
    #             )
    #             raise RuntimeError(
    #                 f"MeshPrivacy SecCPT 任务失败：{message}"
    #             )
    #
    #         if time.monotonic() >= deadline:
    #             raise TimeoutError("MeshPrivacy SecCPT 任务超时")
    #
    #         time.sleep(1)
    #
    #     # 4. 将返回的 cookies 合并进当前会话
    #     domain = urlsplit(target_url).hostname
    #     returned_cookies = result.get("cookies") or {}
    #
    #     if isinstance(returned_cookies, dict):
    #         for name, value in returned_cookies.items():
    #             if value is not None:
    #                 self.cookies.set(
    #                     str(name),
    #                     str(value),
    #                     domain=domain,
    #                     path="/",
    #                 )
    #
    #     # 有些结果只返回 token
    #     token = result.get("sec_cpt_token")
    #     if token and "sec_cpt" not in returned_cookies:
    #         self.cookies.set(
    #             "sec_cpt",
    #             str(token),
    #             domain=domain,
    #             path="/",
    #         )
    #
    #     return result


    def get_data(self):
        headers = {
            'accept': '*/*',
            'accept-language': 'zh-CN,zh;q=0.9',
            'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'origin': 'https://event.thaiticketmajor.com',
            'priority': 'u=1, i',
            'referer': 'https://event.thaiticketmajor.com/user/signin.php?redir=/index.html',
            'sec-ch-ua': SEC_CH_UA,
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"macOS"',
            'sec-fetch-dest': 'empty',
            'sec-fetch-mode': 'cors',
            'sec-fetch-site': 'same-origin',
            'user-agent': USER_AGENT,
            'x-requested-with': 'XMLHttpRequest',
            # 'cookie': '_twpid=tw.1774633054924.949198616115934518; _ga=GA1.1.583008770.1774633055; __lt__cid=a70cb795-d021-4a65-beb1-c37ba522fbd8; _tt_enable_cookie=1; _ttp=01KN9SEKC5ACK31GH1RJZRA4J6_.tt.1; ttcsid_D66LMBBC77U5LKV8L9P0=1775836939329::9INQUAZLHwUkl-RmuOZO.6.1775836967387.1; ttcsid_CPI7FGBC77UFVACF38LG=1775876714956::Qchcsl2d2UAFb0huoCeO.1.1775876722198.1; ttcsid=1775876714957::hn0Uxz5gsb1G4HNy57Eb.7.1775876722198.0::1.5244.7027::134527.5.35.785::0.0.0; _fbp=fb.1.1774633055623.445284583640272838.AQYAAQIB; _ga_23MNM88RZM=GS2.1.s1777745446$o1$g1$t1777745479$j27$l0$h0; __la=th; ttm_lang_served=th; HWWAFSESID=3d28a7f4d0a953ba10; HWWAFSESTIME=1791296236687; PHPSESSID=259d80c890de66395b6fd11d52361de2; _clck=53nfrg%5E2%5Egaa%5E0%5E2277; _gcl_au=1.1.682846113.1791986951; __lt__sid=e8a86b59-2113b5c1; expires=Fri, 13-Nov-2026 15:23:14 GMT; ak_bmsc=9B5E3014785835F09E91ACB7266C9D28~000000000000000000000000000000~YAAQjtQ7F77VI/OgAQAANhIDOwGsSoScflg8z/ET0DCS/zzns/IEbbK5HSH4xRqBIA7/ztazEEu/RRzJfbGa4pfMy/7lcSG5bQWaDRFPYRkJ2+NrQAsBrTDP9oQZMjdLuHOXpZBqUsv3ElfXynZe+93xl0Kgt98UIlFJY6N60Zq/owD4hOgm+3D/vpiE43r4K24LaOc/8px2T1n3souPY7ofj+uHX+SNYvYvF810BgBVQkoHweGvEEFbcc4MsH74givM+iQ9uj8zo7Cuv/ei+4Iz1/TkWxb9r9mHBsQ1pRVaUvSZ88TeiIuL+5B41eI58YFIfgCwgo7AXxi3IBowlGU/KMsI4/r8SDni5lJ5p70kjqHOaQjhIwNNSDjufpiwqoweSqf2VPpL+eoQQEXqJXLfCkCr0IYNeVGslDh+6/chdBQRPEctPvUPP/aYzgE85QmvsX7ga3d9MTCCJUXMt2M4n7JoXSjsqaYNOA+O2EuNIPc1lthst7FxqWq25S30YhE0qhO9DT1glw0lnYhw2gIWkghMjBY14wgE7Ui/4+9lEke/AjKHFkDuqsHa0CuIDbdIf7GWEc2XzCK9Z8YpoovlGY6rtXX4zw7dCtOwZqbBuCmXdPo1; bm_sv=023886C0DD531C8DFC086B40595BD004~YAAQjtQ7F7/VI/OgAQAANhIDOwFHFNV/gK7ezYX3KOLWBTMBZAwjhlUioLs+WQD6BTnwgZYh0xjvzbznY3HceEDtEx1zoCkHU8CXqO6orIedhhsVVlX7jJLbeNXLUiqj9OktqD7pcetQdzS+TjuYQvkw2At7joYugTRMspOA7RrfpgNjxrf9euiuC1SKqcRFTp3E4/CxK7rmI6Jg28XOi9NVahJhXt6ygYYS6hRHGsUGIR80w6TCCmsF0edCOnWQ3jc33gF2wkavqzqIKG5Punxm~1; bm_sz=D0F20483624A08864F069FC03F5B94E2~YAAQjtQ7F8DVI/OgAQAANhIDOwF54Ne+b2TSwbzVbmydCnL+NWxeFzv57w4gQhjUtJsN6hkJWj6dM1vBcAdRrHVwfGgQJDsev5Xi0aMAoMuHAODqknVBBPWxTjsNCxqMpJcJaRpefh6e6cZNrEyhLiaRpycUNiNlqtfHHtP9/pq/cXNe5wYnNV0wFIxU3lWAAujfU3evsvIoTncWpWWKMwdsTgDz4Ar1izaW8SNLdfIFKC1R4jx9tO3IXV3pQzYgg/Af2Bh2Or8SpTHNjDpiD3UmDRo810WPNHF0+nn0/80tJCwRsU+P3amnYRv12xg+nMYYy+c1Q1KbYG/8BmS3V1FYIuPfiuhSK2h3ngVkY9QYOE98ck8JZEFpVGeqgQfBYZM2EhXYO5xHgMwBEQUaoMUgbfhlodSa+pJEAi0+mharrS3QvulmCCjHM+d4P9PljSV7dpU2eOw+jLZIcc/JWS7yMsJOhNM5uAQstNqiFDG1RyF0afOl4IMeqshUWBSEhqkK2gP7M6EdkBuTOODx8PVO5rroDxrWHYabEmQco+oy/KdK4XwvExnh/GOj~3354950~4404788; __gads=ID=9c21caf9b58d286f:T=1774633055:RT=1791991421:S=ALNI_Mbhk8eupWyoDOuCaU9h2Mb6MigJEw; __gpi=UID=00001230dbe4f1f4:T=1774633055:RT=1791991421:S=ALNI_MavNOWM0JFtua-HGeU9F5YWEIsLyA; __eoi=ID=f2b4cf18e4090e48:T=1790488466:RT=1791991421:S=AA-AfjaGKERGzWawIAM4NIV9Zc1S; _clsk=xdcotc%5E1791991422678%5E4%5E0%5Eb.clarity.ms%2Fcollect; _abck=F0D05186198F1176A3A9756678A79112~0~YAAQjtQ7F93VI/OgAQAA3h8DOxBm5s9pVlj375b8I2iWq0q7I8pvmuCeRzdtnBHk8YgZ6ShZD/WY7sY07MgWsIdGwG5mjTlZo/wQ1lhwjqlfmcYcnN236ricFK48faBPHIL2kmMHYZhvp2hYfI0W/zLrzfRnC7qeMxkP70nGpPPNupaykeaAG5asiSh/nyyuQPjv8O15faQMOLTnMED2ElqnrtKg+gmzoHFssG9bjpxL4r16XxNi4tbJ8/2KVpstT8rBdyyi+wZR7m0l4p+85lyXxmXCv/736Ne+5ZKWyFcd5YP3Hk2ORRoHREQOjiuvMFppL7OH9rVmdTk73aWwT+PY/v890UicCVmbj9pYD78AC3/r3Y2hp5byel/aZCZU3dNh7HIjdQE8y4oRfTwdcExtWA/wKtfYXIWy1VEesuxqNFEhyQcRjUlMbH5uAdkVbjWW37KlAGHo5GcIt8kgzqNVyKcUrwcxV3yQipbyo3P/UaGNQRWNOHp/IUZzwv1CTUBVuejBbMwB1Aimih1pRsKJZMw/S1Te7jguP5NQ9MsY/2Dvo5R8C7AnEuLZAQ3wWgJl02pZVmsMCqgqeaE6hKWFO/MT4/n+bzgkgREz67bvElONKNW+QditjZ/1J7aXuKcB2bcNgPYZ2qffCL+mqlJ+mPQi/2XGbwYUM8nIzoTuBW1X/iNGwX9+MLF6TFvrA24dtH8RiiZlykawN5RAAmxe3vU/bbxekiJFtns0FYkXjhjVUABSvEjQNgeM+UgRQO2Qw+51AyM6GTMaSCue5W5wrX23BkRYAQqG6KXhpk1hj1TFfKKwZ7FUBZ2O/zfhauqykZwcT9FRQiN/kJOdbccgMTogfs69UnQ/5NSGOmDO3A0+6YM727TDwNHdNUnnu5E9F1A5rMa7bxVO8I2O7Oo8d5u/jsZ67LdO8a2u1VhMWGhOC7uLbUwJCOFr5RMeqpEfEjidMl1EAQ==~-1~-1~-1~AAQAAAAG%2f%2f%2f%2f%2fxudRr25GRaNjPxz9K5wFXsWnqkg+MCegpugpXv43sgfQwszBT5rNgM0BzCui8JC+ROg%2fT6KOpzOaleQdgUmT950y0UaTPTbEGTBlOULLm6pn6VjBLoZxIdmr%2fFFWPFGXw73NdU%3d~-1; _twsid=1791990983947-40026724.11.1791991431527; _ga_VQH8622D4L=GS2.1.s1791986954$o34$g1$t1791991434$j14$l0$h0',
        }
        url = "https://event.thaiticketmajor.com/inc/check_user_signin.php"
        params = {
                     'username': 'dqwdqdas@gmail.com',
                     'password': 'qwer1234',
                     'redir': 'https://event.thaiticketmajor.com//index.html',
                     'ttk': self.ttk,
                 }

        response = requests_go.post(url, headers=headers, cookies=self.cookies, data=params, tls_config=self.tls)
        print(response.status_code)
        print(response.text)
        self.update_cookies(response)
        # if response.status_code == 428:
        #     self.sec_cpt(response)
        #
        #     response = requests_go.post(
        #         url,
        #         headers=headers,
        #         cookies=self.cookies,
        #         data=params,
        #         tls_config=self.tls,
        #     )
        #
        #     print(response.status_code)
        #     print(response.text)
        #     self.update_cookies(response)

        return response



# sleep(2)
# akamai.get_data()
# sleep(2)
# akamai.get_data()
# sleep(2)
# akamai.get_data()

