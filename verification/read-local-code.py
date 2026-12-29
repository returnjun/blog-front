"""Read only generated test addresses and matching purposes in the loopback SMTP Maildir."""
import os
import re
import sys
from email import policy
from email.parser import BytesParser
from pathlib import Path

address = sys.argv[1]
purpose = sys.argv[2] if len(sys.argv) > 2 else 'reader'
prefix, action = {'reader': ('photo', '春日部邮局'), 'bind': ('recovery', '绑定写作台找回邮箱'),
                  'reset': ('recovery', '重置写作台密码')}[purpose]
if os.getenv('BLOG_QA_LOCAL_SMTP') != '1' or not re.fullmatch(prefix + r'-[0-9]+@example\.test', address):
    raise ValueError('Use the isolated test inbox and a generated test address')
folder = Path(os.getenv('BLOG_QA_MAILDIR', Path(__file__).resolve().parents[1] / 'inbox/maildir')) / 'new'
for path in sorted(folder.glob('*'), key=lambda file: file.stat().st_mtime_ns, reverse=True):
    message = BytesParser(policy=policy.default).parsebytes(path.read_bytes())
    if str(message['To']) == address and action in str(message['Subject']):
        code, = re.findall(r'(?m)^([0-9]{6})\s*$', message.get_body().get_content())
        print(code)
        break
else:
    raise ValueError('No verification email in local Maildir')
