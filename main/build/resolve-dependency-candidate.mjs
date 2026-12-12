import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const main=JSON.parse(fs.readFileSync('main/package.json','utf8'));
main.version='0.16.5-wayland.10';
main.devDependencies={...main.devDependencies,...main.optionalDependencies};
delete main.optionalDependencies;
main.devDependencies.electron='45.7.0';
main.devDependencies.ws='8.23.2';
main.devDependencies['electron-updater']='6.8.12';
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
