import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
function latestMajor(name, major, min) {
  const versions = JSON.parse(execFileSync('npm', ['view', `${name}@${major}`, 'version', '--json'], {encoding:'utf8'}));
  const all = (Array.isArray(versions)?versions:[versions]).filter(v=>new RegExp('^'+major+'\\.\\d+\\.\\d+$').test(v));
  const parts=v=>v.split('.').map(Number);
  const cmp=(a,b)=>{const x=parts(a),y=parts(b);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2]};
  all.sort(cmp);
  const version=all.at(-1);
  if (!version || cmp(version,min)<0) throw new Error(`No verified fixed version for ${name} (need >=${min})`);
  return version;
}
const main=JSON.parse(fs.readFileSync('main/package.json','utf8'));
main.version='0.16.5-wayland.10';
main.devDependencies={...main.devDependencies,...main.optionalDependencies};
delete main.optionalDependencies;
main.devDependencies.electron='45.7.0';
main.devDependencies.ws=latestMajor('ws',8,'8.23.0');
main.devDependencies['electron-updater']=latestMajor('electron-updater',6,'6.8.9');
delete main.allowScripts['electron@40.10.6'];
main.allowScripts['electron@45.7.0']=true;
main.overrides={...main.overrides,'dbus-next':{'xml2js':'0.6.2'}};
const renderer=JSON.parse(fs.readFileSync('renderer/package.json','utf8'));
renderer.dependencies.vue='3.5.47';
renderer.dependencies['vue-i18n']='11.4.29';
for(const [dir, manifest] of [['main',main],['renderer',renderer]]) {
  fs.writeFileSync(dir+'/package.json',JSON.stringify(manifest,null,2)+'\n');
  execFileSync('npm',['install','--package-lock-only','--ignore-scripts','--no-audit','--no-fund'],{cwd:dir,stdio:'inherit'});
}
console.log('Candidate exact versions:',JSON.stringify({electron:main.devDependencies.electron,ws:main.devDependencies.ws,updater:main.devDependencies['electron-updater'],vue:renderer.dependencies.vue,i18n:renderer.dependencies['vue-i18n'],xml2js:main.overrides['dbus-next'].xml2js}));
