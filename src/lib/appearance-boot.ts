/**
 * The pre-paint appearance boot.
 *
 * There is no server render to read localStorage, so without this a page would
 * flash the default palette and bundled faces for one frame before React wakes
 * up. It only reads non-secret UI preferences, validates every value before
 * using it, and never throws. Imported font bytes are not touched here: the
 * role variable points at the internal family name before first paint, and the
 * FontProvider registers the FontFace from IndexedDB once React mounts.
 */
const FONT_BOOT = String.raw`
var fs=[['np_font_display','--ff-display','--ff-default-display'],['np_font_body','--ff-sans','--ff-default-sans'],['np_font_ledger','--ff-ledger','--ff-default-ledger'],['np_font_mono','--ff-mono','--ff-default-mono']];
var fr={display:'--ff-default-display',body:'--ff-default-sans',ledger:'--ff-default-ledger',mono:'--ff-default-mono'};
var q=function(v){return '"'+v.replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"'};
for(var i=0;i<fs.length;i++){
  var v=g(fs[i][0]);
  if(!v)continue;
  if(v.indexOf('local:')===0){
    var f=v.slice(6).trim();
    if(f&&f.length<=120&&!/[\u0000-\u001f\u007f]/.test(f))d.style.setProperty(fs[i][1],q(f)+', var('+fs[i][2]+')');
  }else if(v.indexOf('imported:')===0){
    var id=v.slice(9);
    if(/^[A-Za-z0-9_-]{1,80}$/.test(id))d.style.setProperty(fs[i][1],q('npfont-'+id)+', var('+fs[i][2]+')');
  }else if(v.indexOf('bundled:')===0){
    var r=v.slice(8);
    if(r==='display'||r==='body'||r==='ledger'||r==='mono'){
      if(fr[r]!==fs[i][2])d.style.setProperty(fs[i][1],'var('+fr[r]+')');
    }
  }
}
`;

export const APPEARANCE_BOOT =
  String.raw`(function(){try{` +
  String.raw`var g=function(k){return localStorage.getItem(k)};var d=document.documentElement;` +
  String.raw`var m=g('np_theme'),a=g('np_accent'),mo=g('np_motion'),s=g('np_sound');` +
  String.raw`d.dataset.theme=(m==='light'||m==='dark'||m==='system')?m:'system';` +
  String.raw`d.dataset.accent=(a==='forest'||a==='ocean'||a==='plum'||a==='ember')?a:'forest';` +
  String.raw`d.dataset.motion=mo==='off'?'off':'on';` +
  String.raw`d.dataset.sound=s==='off'?'off':'on';` +
  FONT_BOOT +
  String.raw`}catch(e){}})()`;
