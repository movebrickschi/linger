// Same parser registry in the desktop and mobile presentation surfaces.
import {C as bash,S as c,_ as dockerfile,a as sql,b as csharp,c as python,d as kotlin,f as json,g as go,h as ini,i as swift,l as php,m as java,n as xml,o as rust,p as javascript,r as typescript,s as ruby,t as yaml,u as markdown,v as diff,w as hljs,x as cpp,y as css} from './highlight-opKSnZta.js';
import powershell from './highlight-powershell.js';
import dos from './highlight-dos.js';
import dart from './highlight-dart.js';
import lua from './highlight-lua.js';
import makefile from './highlight-makefile.js';
import {fish,nushell} from './highlight-extra.js';
for(const [name,grammar] of Object.entries({bash,c,dockerfile,sql,csharp,python,kotlin,json,go,ini,swift,php,java,xml,rust,javascript,typescript,ruby,yaml,markdown,diff,cpp,css,powershell,dos,dart,lua,makefile,fish,nushell}))hljs.registerLanguage(name,grammar);
window.lingerFormat?.configure({highlight:(source,language)=>hljs.getLanguage(language)?hljs.highlight(source,{language,ignoreIllegals:true}).value:source.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')});
