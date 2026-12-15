// Local shell grammars shared by desktop and mobile; highlight.js grammar API.
export function fish(hljs) {
  const variable = {scope:'variable',begin:/\$(?:[\w]+|\{[^}]*\})/};
  return {name:'Fish',keywords:{keyword:'function end if else switch case while for in begin break continue return and or not',
    built_in:'set echo printf string math status command builtin source functions contains count test read type alias abbr argparse complete eval exec exit',literal:'true false'},
    contains:[hljs.HASH_COMMENT_MODE,{scope:'string',begin:/"/,end:/"/,contains:[hljs.BACKSLASH_ESCAPE,variable]},
      hljs.APOS_STRING_MODE,variable,hljs.C_NUMBER_MODE,{scope:'attr',begin:/--?[a-zA-Z][\w-]*/}]};
}
export function nushell(hljs) {
  return {name:'Nushell',aliases:['nu'],keywords:{keyword:'def export extern alias let mut const if else match for in while loop break continue return try catch do use source module overlay hide where each reduce',
    built_in:'open save get select reject insert update upsert collect describe into from to print input ls cd pwd mkdir rm cp mv',literal:'true false null nothing'},
    contains:[hljs.HASH_COMMENT_MODE,{scope:'string',begin:/\$?"/,end:/"/,contains:[hljs.BACKSLASH_ESCAPE,{scope:'variable',begin:/\$[\w.]+/}]},
      hljs.APOS_STRING_MODE,{scope:'string',begin:/`/,end:/`/},{scope:'variable',begin:/\$[\w.]+/},hljs.C_NUMBER_MODE,{scope:'attr',begin:/--?[a-zA-Z][\w-]*/}]};
}
