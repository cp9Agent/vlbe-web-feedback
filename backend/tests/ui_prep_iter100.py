# UI prep/restore for iteration 100 presence tests. usage: python ui_prep_iter100.py <ava_privacy> <leo_status> | restore
import os
import sys

import requests
from dotenv import load_dotenv

load_dotenv('/app/frontend/.env')
API = os.environ['EXPO_PUBLIC_BACKEND_URL'].rstrip('/') + '/api'


def L(e):
    r = requests.post(API + '/auth/login', json={'email': e, 'password': 'demo1234'}, timeout=30).json()
    s = requests.Session()
    s.headers['Authorization'] = 'Bearer ' + r['token']
    return s


a, l = L('ava@buddystream.app'), L('leo@buddystream.app')
if sys.argv[1] == 'restore':
    print(a.patch(API + '/me', json={'status': 'online', 'away_message': '', 'presence_privacy': 'everyone'}).status_code)
    print(l.patch(API + '/me', json={'status': 'online', 'presence_privacy': 'everyone'}).status_code)
else:
    print(a.patch(API + '/me', json={'presence_privacy': sys.argv[1], 'status': 'busy'}).status_code)
    print(l.patch(API + '/me', json={'status': sys.argv[2]}).status_code)
