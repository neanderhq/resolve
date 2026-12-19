"""Check the public template's read-only CI and repository contract."""
import json
import re
import subprocess
from pathlib import Path
import yaml
ROOT = Path(__file__).resolve().parents[1]
def require(ok, message):
    if not ok:
        raise SystemExit(message)
for filename in ['README.md', 'LICENSE', 'SECURITY.md', '.neander/template.yaml', '.neander/compose.yaml', '.github/dependabot.yml', 'docs/limitations.md']:
    require((ROOT / filename).is_file(), f'Missing {filename}')
for filename in ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS']:
    require(not (ROOT / filename).exists(), 'No automatic reviewer routing in template repositories')
# Ignore developer-local tool output; exported snapshots may contain only committed source.
if (ROOT / '.git').exists():
    tracked = subprocess.check_output(['git', 'ls-files', '--', '.neander_tmp'], cwd=ROOT, text=True).strip()
    require(not tracked, 'Do not commit private tool output')
else:
    require(not (ROOT / '.neander_tmp').exists(), 'Exported source must not contain private tool output')
package = json.loads((ROOT / 'package.json').read_text())
require(package['name'] == 'resolve' and package['license'] == 'MIT', 'Keep Resolve identity and MIT license')
require(not set(package['scripts']).intersection(['preinstall', 'install', 'postinstall', 'prepare']), 'Review lifecycle hooks before execution')
compose = yaml.safe_load((ROOT / '.neander/compose.yaml').read_text())
bindings = compose['x-neander']['environment']
publisher_services = {entry['service'] for entry in bindings if entry['name'] == 'NEANDER_AUTH_FIRST_PUBLISHER_URL'}
credential_mode_services = {
    entry['service'] for entry in bindings
    if entry['name'] == 'NEANDER_AUTH_CREDENTIAL_MODE'
    and entry.get('source') == 'provisioned'
    and entry.get('provider') == 'IdentityPlatform'
    and entry.get('required') is False
}
require('web' in publisher_services, 'Declare NEANDER_AUTH_FIRST_PUBLISHER_URL for web')
missing_modes = ', '.join(sorted(publisher_services - credential_mode_services))
require(not missing_modes, f'{missing_modes}: declare NEANDER_AUTH_CREDENTIAL_MODE as optional and provisioned by IdentityPlatform')
template = yaml.safe_load((ROOT / '.neander/template.yaml').read_text())
gallery = [template['thumbnail'], *template['screenshots']]
require(gallery == [f'.neander/screenshots/{name}.png' for name in ('cover', 'setup', 'conversation', 'knowledge', 'reports')],
        'Keep the Resolve gallery cover and editorial order')
for filename in (ROOT / '.github/workflows').glob('*.yml'):
    raw = filename.read_text()
    data = yaml.load(raw, Loader=yaml.BaseLoader)
    require(data.get('permissions') == {'contents': 'read'}, f'{filename.name}: use read-only permissions')
    require('pull_request_target' not in data['on'], 'Do not run untrusted app code with elevated events')
    require('secrets.' not in raw, 'Public CI needs no repository/cloud secrets')
    for job in data['jobs'].values():
        require('permissions' not in job and 'environment' not in job, 'No elevated jobs or human gates')
        for step in job.get('steps', []):
            action = step.get('uses', '')
            if action:
                require(re.search(r'@[a-f0-9]{40}$', action), f'Pin action SHA: {action}')
            if action.startswith('actions/checkout@'):
                require(step.get('with', {}).get('persist-credentials') == 'false', 'Discard checkout credentials')
print('Public Resolve repository contract passed.')
