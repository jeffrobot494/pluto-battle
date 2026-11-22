const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./index-DkWc6jyV.js","./preload-helper-Ct5FWWRu.js","./core-CUZ70pdB-BA1gbrF-.js","./main-B0nmsMld.js","./rundot-storage-DUmcGS3a.js","./runtime-DpVGEuv8.js","./game-settings-DqkM0qwO.js","./audio-preferences-BKH7jb4_.js","./save-file-D4GUVTVA.js","./save-file-CxBa4yhw.css","./game-controllers-LOC11HAo.js","./upgrade-menu-CbkYMD0O.js","./music-7ST71Ium.js","./mission-replay-Ej3fCXPE.js","./platform-Cs7B8Q8I.js","./mission-battle-DWCyZBc4.js","./mission-B-wwZ07P.js","./mission-deploy-DGiu2bXM.js","./mission-battle-Cg_xiGc-.css","./mission-DN-8X4hA.css"])))=>i.map(i=>d[i]);
import{_ as ee}from"./preload-helper-Ct5FWWRu.js";import{h as Ye,u as ve,r as dt,a as lt}from"./runtime-DpVGEuv8.js";import{i as ze,d as ht,c as K,L as pt,r as mt,s as ut,T as Qe,G as ft,b as gt,e as vt,f as Ue,g as ye,h as yt,j as Ne,k as wt,l as Re,m as bt,u as xt,n as St}from"./run-content-BFrx8fiO.js";import{U as _t,v as Ie,x as $t,a5 as Oe,a6 as Ge,g as Ct,j as je,h as Et,f as kt,w as Mt,l as At}from"./game-settings-DqkM0qwO.js";import{d as Vt}from"./platform-Cs7B8Q8I.js";import{O as Lt,M as L,P as Fe,S as ie,B as ne,C as re,G as J,a as oe,I as Xe,b as Ze,c as Tt,F as Pt,L as xe,d as et,e as R,A as zt,R as Ut,D as Nt,f as Rt,E as It,W as Ot,H as Gt,g as jt,h as Ft,i as Ht,V as W,j as qt,k as tt,m as Z}from"./music-7ST71Ium.js";/* empty css                */import"./mission-B-wwZ07P.js";import"./game-controllers-LOC11HAo.js";import"./audio-preferences-BKH7jb4_.js";function Wt(){return Ye()}function Dt(){let i=null;return{async read(){return i},async swap(e,a){return e!==i?{swapped:!1,currentValue:i}:(i=a,{swapped:!0,currentValue:i})}}}class Se{raw;state;pending;writing=!1;storage;content;constructor(e,a,t){this.storage=e,this.content=a,this.raw=t,this.state=this.parse(t)}static async open(e,a){return new Se(e,a,await e.read())}replaceContent(e){if(this.writing)throw new Error("Wait for the campaign action to finish.");this.content=e,this.state=this.parse(JSON.stringify(this.state))}get save(){return this.state}parse(e){try{const a=e===null?ze(this.content.settings):ht(e);return a.run&&K(a,this.content),a}catch{return ze(this.content.settings)}}adopt(e){this.state=this.parse(e),this.raw=e}async commit(e,a=crypto.getRandomValues(new Uint32Array(4)).join("-")){if(this.writing)throw new Error("A campaign save is already in progress.");this.writing=!0;try{if(this.pending){const u=await this.storage.read(),c=this.pending;if(this.pending=void 0,u!==this.raw){if(this.adopt(u),u===c.raw&&a===c.operation)return this.state;throw new Error("Campaign progress changed elsewhere. The latest save was loaded.")}}const t={...e(this.state),revision:this.state.revision+1,operation:a},s=JSON.stringify(t);this.pending={raw:s,operation:a};let r;try{r=await this.storage.swap(this.raw,s)}catch(u){const c=await this.storage.read().catch(()=>{});if(c!==void 0&&c===s)r={swapped:!0};else if(c!==void 0&&c!==this.raw)r={swapped:!1,currentValue:c};else throw c!==void 0&&(this.pending=void 0),u}if(this.pending=void 0,!r.swapped)throw this.adopt(r.currentValue),new Error("Campaign progress changed elsewhere. The latest save was loaded.");return this.state=t,this.raw=s,t}finally{this.writing=!1}}}const Bt={"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"},P=i=>String(i).replace(/[&<>"']/g,e=>Bt[e]),C=i=>`${i.toLocaleString()} cr`,te=i=>_t.find(e=>e.id===i)?.name??i,_e=i=>`<dl class="campaign-facts">${i.map(([e,a])=>`<div><dt>${e}</dt><dd>${a}</dd></div>`).join("")}</dl>`,at=i=>`<dl class="campaign-ledger">${i.map(([e,a])=>`<div><dt>${e}</dt><dd>${a}</dd></div>`).join("")}</dl>`;function Kt(i,e,a){const t=i.outcome==="plutonians",s=i.report;return`<section class="campaign-page report-page ${t?"won":"lost"}">
    <header class="campaign-heading"><div><p>${P(e)}</p><h1>${t?"Victory":"Defeat"}</h1></div></header>
    <details class="report-section">
      <summary>Credits <span>${C(s.closing)} remaining</span></summary>
      <div class="report-details">${at([["Starting balance",C(s.opening)],["Enemy kills",`+${C(s.enemyCredits)}`],["Level victory",`+${C(s.payout)}`],["Charges",`−${C(s.charges)}`],...s.refunds?[["Refunds",`+${C(s.refunds)}`]]:[],["Remaining",C(s.closing)]])}</div>
    </details>
    <details class="report-section">
      <summary>Soldiers <span>${s.living.toLocaleString()} remaining</span></summary>
      <div class="report-details">
        ${_e([["Casualties",s.casualties],["Enemies killed",i.defeated]])}
        <p class="campaign-muted">${s.field} on the field · ${s.evacuated} evacuated · ${s.reserve} in reserve</p>
        <h2>Equipment</h2>
        <table><thead><tr><th>Item</th><th>Bought</th><th>Kept</th><th>Spent</th><th>Lost</th></tr></thead><tbody>
          ${s.gear.filter(r=>r.bought||r.retained||r.consumed||r.lost).map(r=>`<tr><th scope="row">${r.item}</th><td>${r.bought}</td><td>${r.retained}</td><td>${r.consumed}</td><td>${r.lost}</td></tr>`).join("")}
        </tbody></table>
        <details class="report-roster"><summary>Soldier report</summary>
          <p class="campaign-muted">Enemy deaths from abilities ${s.abilityKills} · Self-inflicted ${s.selfInflicted} · Unattributed ${s.unattributed}</p>
          <table><thead><tr><th>Soldier</th><th>Status</th><th>Kills</th></tr></thead><tbody>${s.soldiers.map(r=>`<tr><th scope="row">${P(r.name)}</th><td>${r.status}</td><td>${r.kills}</td></tr>`).join("")}</tbody></table>
        </details>
      </div>
    </details>
    <p class="campaign-error" data-report-error role="alert" hidden></p>
    <div class="campaign-actions"><button data-report-action="retry"${t?"":' class="primary"'}>Retry level</button>
      ${t?`<button class="primary" data-report-action="continue">${a?"Accept victory":"Continue"}</button>`:""}</div></section>`}function Jt(i,e,a){const{campaign:t,accepted:s,armorySpent:r,promoted:u}=i,c=s.reduce((p,l)=>p+l.earned,0),m=s.reduce((p,l)=>p+l.casualties,0),d=s.reduce((p,l)=>p+l.spent,r);return`<section class="campaign-page victory-page"><header class="campaign-heading"><div><p>${P(t.planet??t.name)}</p><h1>Campaign victory</h1></div></header>
    ${t.rewards?.length?`<section class="campaign-block campaign-award"><h2>Equipment unlocked</h2><strong>${t.rewards.map(te).join(", ")}</strong><p class="campaign-muted">Available to buy in future battles.</p></section>`:""}
    ${_e([["Levels won",s.length],["Survivors",e],["Casualties",m]])}
    <section class="campaign-block"><h2>Army carried forward</h2>${at([["Soldiers promoted",u],["Campaign earnings",C(c)],["Campaign spending",C(d)],["Credits carried forward",C(a)]])}</section><button class="primary" data-return>Return to ship</button></section>`}const A=3229009,G=1582638,j=726044,He=15238734,qe=7725044,We=`
  varying vec2 panelUV;
  void main() {
    panelUV = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;function De(i=16777215){const e=new Ze({color:i,roughness:.75,metalness:.23});return e.onBeforeCompile=a=>{const t=`
      varying vec3 bridgePosition;
      varying vec3 bridgeFace;
      varying vec2 bridgeUV;
    `;a.vertexShader=t+a.vertexShader.replace("#include <begin_vertex>",`
      #include <begin_vertex>
      vec4 bridgeVertex = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        bridgeVertex = instanceMatrix * bridgeVertex;
      #endif
      bridgePosition = (modelMatrix * bridgeVertex).xyz;
      bridgeFace = abs(normal);
      bridgeUV = uv;
    `),a.fragmentShader=t+`
      float metalHash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float metalNoise(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(metalHash(cell), metalHash(cell + vec2(1, 0)), f.x),
                   mix(metalHash(cell + vec2(0, 1)), metalHash(cell + vec2(1, 1)), f.x), f.y);
      }
    `+a.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      // Sample along each box face at the same scale, including long beams and thin trim.
      vec2 surface = bridgePosition.xy * bridgeFace.z +
                     bridgePosition.xz * bridgeFace.y +
                     bridgePosition.zy * bridgeFace.x;
      float footprint = max(length(dFdx(surface)), length(dFdy(surface)));
      float mottling = metalNoise(surface * 2.6);
      float abrasion = metalNoise(surface * vec2(4.0, 52.0));
      abrasion = mix(abrasion, 0.5, smoothstep(0.009, 0.057, footprint));
      vec2 scratchUV = mat2(0.999, -0.045, 0.045, 0.999) * surface * vec2(3.3, 20.0);
      vec2 scratchCell = floor(scratchUV);
      float scratchSeed = metalHash(scratchCell);
      vec2 scratch = fract(scratchUV) - vec2(0.5, 0.31 + 0.38 * metalHash(scratchCell + 82.0));
      scratch.y += scratch.x * (scratchSeed - 0.94) * 2.2;
      float scratchWidth = max(0.03, fwidth(scratchUV.y));
      float scratchLine = (1.0 - smoothstep(0.012, scratchWidth + 0.012, abs(scratch.y)))
                          * (1.0 - smoothstep(0.08, 0.37, abs(scratch.x)));
      scratchLine *= smoothstep(0.88, 0.99, scratchSeed) * (1.0 - smoothstep(0.008, 0.065, footprint));

      vec2 toEdge = min(bridgeUV, 1.0 - bridgeUV) / max(fwidth(bridgeUV), vec2(0.00001));
      float edgeWear = (1.0 - smoothstep(0.45, 1.8, min(toEdge.x, toEdge.y)))
                       * smoothstep(0.28, 0.82, metalNoise(surface * 21.0));
      diffuseColor.rgb *= 0.65 + mottling * 0.53 + abrasion * 0.22;
      diffuseColor.rgb += vec3(0.024, 0.036, 0.046) * (scratchLine * 0.55 + edgeWear * 0.7);
    `).replace("#include <roughnessmap_fragment>",`
      #include <roughnessmap_fragment>
      roughnessFactor = clamp(roughnessFactor + mottling * 0.21 - 0.105 - edgeWear * 0.18, 0.4, 1.0);
    `)},e}function Yt(i){const e=[],a=[],t=new Lt;function s(l,n,f,T,$,M,b,E=0,x=!1){t.position.set(l,n,f),t.rotation.z=E,t.scale.set(T,$,M),t.updateMatrix(),(x?a:e).push({matrix:t.matrix.clone(),color:b})}const r=new L(new Fe(56,34),new ie({vertexShader:We,fragmentShader:`
      varying vec2 panelUV;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        vec2 p = panelUV * vec2(56.0, 34.0);
        vec2 cell = floor(p * 12.0);
        float star = 1.0 - smoothstep(0.02, 0.20, length(fract(p * 12.0) - 0.5));
        star *= pow(hash(cell), 35.0);
        float band = exp(-abs(p.y - 16.5 - 0.5 * sin(p.x * 0.24)) * 0.46);
        vec3 color = vec3(0.003, 0.007, 0.015) + band * vec3(0.009, 0.031, 0.05);
        color += star * vec3(0.45, 0.65, 0.78);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `}));r.position.set(5.5,2.6,-9),i.add(r),s(5.5,-.55,.6,32,.65,11,j),s(5.5,5.75,-.8,32,.65,8,G),s(5.5,12.46,-4.35,46,14,.5,924453),s(5.5,-8.24,-4.35,46,15,.5,726559),s(5.5,5.25,-2.6,32,.33,.65,A),s(5.5,4.99,-2.25,32,.14,.42,j),s(5.5,.24,-3.5,32,1.03,.48,G),s(5.5,.8,-3.2,32,.13,.72,A);for(let l=-2;l<=4;l++){const n=l*5.5;s(n,-.18,2,5.42,.12,7.9,G),s(n,-.1,3.3,4.75,.024,.06,A),s(n,5.39,.1,5.34,.17,2.1,2307134),s(n,5.29,.28,2.1,.03,.09,6204348,0,!0),s(n+2.7,5.47,-.2,.2,.22,5.5,A),s(n,6.71,-3.98,5.31,1.58,.25,G),s(n,6.02,-3.82,4.89,.16,.1,A),s(n,6.99,-3.81,3.84,.19,.08,j),s(n,-1.39,-3.98,5.31,1.17,.3,G),s(n,-1.78,-3.8,4.48,.11,.13,A);for(const f of[-1,1])s(n+f*2.22,-.09,3.3,.76,.026,.075,He,0,!0),s(n+f*1.9,6.34,-3.8,.38,.055,.07,5470339,0,!0)}const u=new Fe(1,1),c=new ne(1.25,.69,.16),m=De(j),d=new ie({uniforms:{trace:{value:new re(16748880)}},vertexShader:We,fragmentShader:`
      varying vec2 panelUV;
      uniform vec3 trace;
      void main() {
        vec2 p = panelUV;
        float grid = max(step(0.94, fract(p.x * 22.0)), step(0.92, fract(p.y * 12.0)));
        float row = floor(p.y * 18.0);
        float bars = step(0.69, fract(p.y * 18.0)) * step(p.x, 0.16 + 0.29 * fract(sin(row * 61.4) * 471.4));
        vec2 center = (p - vec2(0.73, 0.49)) * vec2(1.0, 0.61);
        float radius = length(center);
        float radar = 1.0 - smoothstep(0.002, 0.008, abs(radius - 0.15));
        radar += 0.6 * (1.0 - smoothstep(0.002, 0.006, abs(radius - 0.095)));
        radar += 0.38 * step(0.57, atan(center.y, center.x) / 6.283 + 0.5) * step(radius, 0.15);
        float edge = step(0.47, abs(p.y - 0.5)) + step(0.49, abs(p.x - 0.5));
        gl_FragColor = vec4(vec3(0.014, 0.007, 0.007) + trace * (grid * 0.066 + bars * 0.53 + radar * 0.53 + edge * 0.32), 1.0);
        #include <colorspace_fragment>
      }
    `});for(const l of[0,11]){for(const n of[-1,1]){const f=l+n*4.12;s(f+n*.38,2.75,-3.28,.62,4.65,.75,G,n*.23),s(f+n*.34,2.8,-2.87,.12,4.2,.12,A,n*.23),s(f-n*.37,4.54,-2.79,.066,.8,.06,qe,n*.23,!0),s(f-n*.48,4.89,-2.72,1.64,.41,.4,A,n*.53)}s(l,.2,.5,5.4,.58,2.45,G),s(l,.49,.5,6.3,.19,2.7,A),s(l,.38,1.87,5.77,.14,.08,j),s(l,.38,1.92,4.6,.024,.028,qe,0,!0),s(l,.58,.33,4.48,.035,1.69,j);for(let n=-4;n<=4;n++)s(l+n*.22,.24,1.75,.09,.16,.06,A,-.19);for(const n of[-1,1]){const f=l+n*3.85;s(f,.27,1.22,1.54,.6,1.55,j),s(f,.62,1.22,1.88,.17,1.72,A),s(f,.54,2.04,1.43,.035,.055,He,0,!0)}for(const n of[-3.83,-2.6,2.6,3.83]){const f=new J;f.position.set(l+n,.92,1.4-(Math.abs(n)-2.6)*.18),f.rotation.set(-.49,-n*.09,0);const T=new L(c,m),$=new L(u,d);$.scale.set(1.1,.55,1),$.position.z=.085,f.add(T,$),i.add(f)}}const p=new ne;for(const[l,n]of[[e,De()],[a,new oe]]){const f=new Xe(p,n,l.length);l.forEach(({matrix:T,color:$},M)=>{f.setMatrixAt(M,T),f.setColorAt(M,new re($))}),i.add(f)}}const Qt=new re(7724798);function Be(i,e,a){return new L(new Rt(i,a?64:32,a?40:20),new ie({uniforms:{tint:{value:new re(e).lerp(Qt,a?.84:.56)},time:{value:0}},transparent:!0,depthWrite:!1,vertexShader:`
      varying vec3 surface;
      varying vec3 viewNormal;
      varying vec2 sphericalUV;
      void main() {
        surface = normalize(position);
        viewNormal = normalize(normalMatrix * normal);
        sphericalUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      varying vec3 surface;
      varying vec3 viewNormal;
      varying vec2 sphericalUV;
      uniform vec3 tint;
      uniform float time;
      float hash(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      float noise(vec3 p) {
        vec3 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
          mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
              mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
      }
      float gridline(float p) {
        return 1.0 - smoothstep(0.015, max(0.034, fwidth(p)), abs(fract(p - 0.5) - 0.5));
      }
      void main() {
        vec3 p = normalize(surface) + vec3(3.6, 1.8, -4.0);
        float relief = noise(p * 3.8) * 0.61 + noise(p * 9.1) * 0.24 + noise(p * 23.0) * 0.11 + noise(p * 68.0) * 0.04;
        float land = smoothstep(0.43, 0.47, relief);
        float coast = 1.0 - smoothstep(0.003, 0.018, abs(relief - 0.45));
        float contours = gridline(relief * 22.0) * land;
        float grid = max(gridline(sphericalUV.x * 24.0) * smoothstep(0.01, 0.13, surface.x * surface.x + surface.z * surface.z),
                         gridline(sphericalUV.y * 12.0));
        float scan = 0.72 + 0.28 * sin(surface.y * 260.0);
        float sweep = exp(-abs(surface.y - (fract(time * 0.14 + 0.35) * 2.6 - 1.3)) * 28.0);
        float rim = pow(1.0 - normalize(viewNormal).z, 2.9);
        float emission = 0.13 + land * 0.22 + coast * 0.8 + contours * 0.36 + grid * 0.26;
        gl_FragColor = vec4(tint * (emission * scan + 1.6 * rim + 0.55 * sweep), 0.69 + rim * 0.29);
        #include <colorspace_fragment>
      }
    `}))}function ae(i,e,a,t){return new L(new Ut(i-e,i,64),new oe({color:a,opacity:t,transparent:!0,side:Nt,depthWrite:!1}))}function Xt(i,e){const a=new J,t=[],s=[];function r(d,p,l,n,f){d.push(p,l,0,n,f,0)}for(const d of[-1,1]){const p=d*(i?2.22:3.56),l=p+d*(i?.54:.4);r(t,p,1.24,p,3.98),r(t,p,3.98,l,4.28),r(t,l,4.28,l,1.59);for(let n=0;n<19;n++){const f=1.68+n*.127,T=n%5===0?.34:.11+n*7%9*.024;r(s,p+d*.06,f,p+d*(.06+T),f)}}const u=[{vertices:t,color:4894152,opacity:.42},{vertices:s,color:16355671,opacity:e?.73:.58}];for(const{vertices:d,color:p,opacity:l}of u){const n=new Tt().setAttribute("position",new Pt(d,3));a.add(new xe(n,new et({color:p,opacity:l,transparent:!0,depthWrite:!1})))}a.position.z=-.05;const c=new J;c.position.set(0,.62,.4),c.rotation.x=-Math.PI/2;for(const d of[.38,.74,1.25,1.34])c.add(ae(d,.017,7924219,d===.38?.86:.55));a.add(c);const m=new L(new R(1.18,.26,1.38,32,1,!0),new ie({transparent:!0,blending:zt,depthWrite:!1,vertexShader:`
      varying vec2 beamUV;
      void main() {
        beamUV = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      varying vec2 beamUV;
      void main() {
        float rays = pow(0.5 + 0.5 * cos(beamUV.x * 150.8), 8.0);
        gl_FragColor = vec4(0.29, 0.76, 1.0, pow(1.0 - beamUV.y, 2.5) * (0.045 + rays * 0.18));
      }
    `}));return m.position.set(0,1.31,.4),a.add(m),a}function Zt(){const i=new J,e=new Ze({color:1258564,emissive:2385019,emissiveIntensity:.48,roughness:.38,transparent:!0,opacity:.87}),a=new oe({color:9300991}),t=new oe({color:16755304}),s=new et({color:6609140,transparent:!0,opacity:.52,depthWrite:!1});function r(u,c,m){const d=new L(u,c);d.position.y=m,c===e&&d.add(new xe(new It(u,15),s)),i.add(d)}r(new R(.28,.67,.55,8),e,1.04),r(new R(.68,.56,.72,8),e,.49),r(new R(.53,.53,.59,8),a,-.15),r(new R(.61,.71,.48,8),e,-.63),r(new R(.72,.49,.26,8),e,-1),r(new R(.68,.68,.055,8),t,.84),r(new R(.66,.66,.04,8),t,-.86);for(let u=0;u<8;u++){const c=u*Math.PI/4,m=new L(new ne(.155,.98,.28),e);m.position.set(Math.sin(c)*.63,-.19,Math.cos(c)*.63),m.rotation.y=c;const d=new L(new ne(.035,.5,.02),a);d.position.set(0,.05,.149),m.add(d),i.add(m)}return i}const st=new W(0,1.6,15),ce=st.clone().normalize(),it=new W(0,ce.z,-ce.y),nt=new W(0,2.81,-.24),rt=2.17;function ea(i){const e=new tt((i.x-50)/15,(50-i.y)/16).clampLength(0,1.8),a=Math.sqrt(rt**2-e.lengthSq());return nt.clone().addScaledVector(it,e.y).addScaledVector(ce,a+.06).add(new W(e.x,0,0))}class ta{constructor(e){this.host=e;try{this.renderer=new Ot({antialias:!0,alpha:!0})}catch{}if(this.renderer){this.renderer.setPixelRatio(Math.min(devicePixelRatio,1.5)),this.renderer.domElement.setAttribute("aria-hidden","true"),e.prepend(this.renderer.domElement);const t=this.renderer.domElement,s={signal:this.events.signal};t.addEventListener("click",r=>{const u=this.buttons[this.planetAt(r)];u&&(u.focus({preventScroll:!0}),u.click())},s),t.addEventListener("pointermove",r=>{t.style.cursor=this.planetAt(r)>=0?"pointer":""},s),t.addEventListener("pointerleave",()=>{t.style.cursor=""},s)}this.scene.add(new Gt(10536927,2630187,1.4));const a=new jt(10213368,2.15);a.position.set(-3,7,2),this.scene.add(a,this.targets),this.renderer&&Yt(this.scene),this.observer=new ResizeObserver(()=>this.layout()),this.observer.observe(e),this.resume()}scene=new Ft;camera=new Ht(-5,5,4,-4,.1,70);renderer;look=new W(0,2.4,0);desired=this.look.clone();size=1;desiredSize=1;targets=new J;globes=[];planetTargets=[];raycaster=new qt;pointer=new tt;events=new AbortController;halos=[];payload;buttons=[];points=[];labels=[];observer;draw=0;reduced=matchMedia("(prefers-reduced-motion: reduce)");clearTargets(){for(const e of this.buttons)e.remove();this.buttons=[],this.points=[],this.labels=[],this.globes=[],this.planetTargets=[],this.renderer&&(this.renderer.domElement.style.cursor=""),this.halos=[],this.payload=void 0,Ke(this.targets),this.targets.clear()}show(e,a,t,s){this.clearTargets();const r=e==="armory";if(this.desired.set(r?11:0,2.4,0),this.desiredSize=1,this.renderer){const u=Xt(!!t,r);if(u.position.x=this.desired.x,this.targets.add(u),r){this.payload=Zt(),this.payload.position.set(11,2.69,.28),this.payload.rotation.z=-.28,this.targets.add(this.payload);for(const[c,m]of[[1.17,1.69],[1.49,2.43],[.87,3.88]]){const d=ae(c,.018,6739956,.54);d.position.set(11,m,.24),d.rotation.set(Math.PI*.38,-.17,.12),this.targets.add(d)}}else if(!t)for(const[c,m]of[[3.38,.14],[2.98,.39]]){const d=ae(c,.016,6732244,.46);d.position.set(0,2.68,-.38),d.scale.y=.29,d.rotation.z=m,this.targets.add(d)}}if(!r){const u=a.length===1?1.32:.63;if(this.renderer&&t){const c=Be(rt,t,!0);c.position.copy(nt),c.rotation.set(.11,-.55,-.17),c.renderOrder=1,this.globes.push(c),this.targets.add(c)}for(const[c,m]of a.entries()){const d=t?ea(m):new W((m.x-50)/12,a.length===1?2.98:4.85-m.y/21,.85);if(this.renderer){if(!t){const n=Be(u,m.color,a.length===1);n.position.copy(d),n.rotation.set(.16,c*2.4,-.23),n.renderOrder=1,this.globes.push(n),this.planetTargets.push(n),this.targets.add(n)}const l=ae(t?.39:u+.18,.018,10152703,m.selected?.92:.27);l.position.copy(d),l.position.addScaledVector(ce,t?.08:u+.01),l.rotation.x=-.1,l.renderOrder=2,this.halos.push(l),this.targets.add(l)}this.points.push(d),this.labels.push(t?d:d.clone().addScaledVector(it,-u-.08));const p=document.createElement("button");p.type="button",p.className=t?"ship-target site-target":"ship-target planet-target",p.dataset.status=m.status,p.setAttribute("aria-label",`${m.label}, ${m.status}`),p.setAttribute("aria-pressed",String(m.selected)),p.textContent=t?String(c+1):m.label,p.onclick=()=>s(c),this.buttons.push(p),this.host.append(p)}}this.layout()}planetAt(e){if(!this.renderer||!this.planetTargets.length)return-1;const a=this.renderer.domElement.getBoundingClientRect();if(!a.width||!a.height)return-1;this.pointer.set((e.clientX-a.left)/a.width*2-1,1-(e.clientY-a.top)/a.height*2),this.raycaster.setFromCamera(this.pointer,this.camera);const t=this.raycaster.intersectObjects(this.planetTargets,!1)[0];return t?this.planetTargets.indexOf(t.object):-1}focus(e,a){this.buttons.forEach((t,s)=>t.setAttribute("aria-pressed",String(s===e))),this.halos.forEach((t,s)=>{t.material.opacity=s===e?.92:.27}),a&&this.points[e]&&(this.desired.x=this.points[e].x*.25,this.desiredSize=1.14)}async approach(e){this.reduced.matches||!this.points[e]||(this.desired.copy(this.points[e]),this.desiredSize=3.1,await new Promise(a=>setTimeout(a,300)))}layout(){const{clientWidth:e,clientHeight:a}=this.host;if(!e||!a)return;const t=e/a,s=Math.max(4.55,t*3.1);this.camera.left=-s,this.camera.right=s,this.camera.top=s/t,this.camera.bottom=-s/t,this.renderer?.setSize(e,a),this.paint(e,a)}paint(e,a){const t=this.reduced.matches,s=t?0:performance.now()/1e3;this.look.lerp(this.desired,t?1:.13),this.size+=(this.desiredSize-this.size)*(t?1:.13),this.camera.zoom=this.size,this.camera.position.copy(this.look).add(st),this.camera.lookAt(this.look),this.camera.updateMatrixWorld(),this.camera.updateProjectionMatrix();for(const r of this.globes)r.material.uniforms.time.value=s;this.payload&&(this.payload.rotation.y=s*.36+.28),this.renderer?.render(this.scene,this.camera),this.labels.forEach((r,u)=>{const c=r.clone().project(this.camera);this.buttons[u].style.left=`${(c.x+1)*e/2}px`,this.buttons[u].style.top=`${(1-c.y)*a/2}px`})}resume(){if(this.draw)return;const e=()=>{this.draw=requestAnimationFrame(e),this.host.clientWidth&&this.host.clientHeight&&this.paint(this.host.clientWidth,this.host.clientHeight)};e()}suspend(){cancelAnimationFrame(this.draw),this.draw=0}dispose(){this.events.abort(),this.suspend(),this.observer.disconnect(),this.clearTargets(),Ke(this.scene),this.renderer?.dispose(),this.renderer?.forceContextLoss()}}function Ke(i){const e=new Set,a=new Set;i.traverse(t=>{if(t instanceof Xe&&t.dispose(),t instanceof L||t instanceof xe){e.add(t.geometry);for(const s of[t.material].flat())a.add(s)}}),e.forEach(t=>t.dispose()),a.forEach(t=>t.dispose())}const aa=["game_loaded","start_screen_viewed","campaign_clicked","campaign_screen_viewed","planet_selected","mission_selected","deployment_viewed","mission_started"];class sa{started;screenAt;screen="loading";context={};reached=new Set;lastCheckpoint="";ended=!1;sink;now;sessionId;constructor(e,a,t){this.sink=e,this.now=a,this.sessionId=t,this.started=this.screenAt=a()}payload(e={}){return{...this.context,...e,schema_version:1,journey_id:this.sessionId,screen:this.screen,elapsed_seconds:Math.max(0,(this.now()-this.started)/1e3),last_checkpoint:this.lastCheckpoint}}event(e,a={}){this.sink.event(e,this.payload(a))}checkpoint(e,a={}){this.lastCheckpoint=e,this.event(e,a),!this.reached.has(e)&&(this.reached.add(e),this.sink.funnel(aa.indexOf(e)+1,e))}view(e,a={}){if(!(this.screen!==e||JSON.stringify(this.context)!==JSON.stringify(a)))return;const s=this.screen,r=Math.max(0,(this.now()-this.screenAt)/1e3);this.screen=e,this.context={...a},this.screenAt=this.now(),this.event("screen_view",{previous_screen:s,previous_screen_seconds:r})}end(e){this.ended||(this.ended=!0,this.event("session_end",{trigger:e,duration_seconds:Math.max(0,(this.now()-this.started)/1e3),screen_seconds:Math.max(0,(this.now()-this.screenAt)/1e3)}))}resume(){this.ended=!1}}const de=[];let we;const ot=Ye();function be(i){we?Promise.resolve().then(()=>i(we)).catch(()=>{}):ot&&de.length<100&&de.push(i)}const w=new sa({event(i,e){be(a=>a.analytics.recordCustomEvent(i,e))},funnel(i,e){be(a=>a.analytics.trackFunnelStep(i,e,"mission_entry_v1"))}},()=>performance.now(),crypto.getRandomValues(new Uint32Array(4)).join("-"));w.checkpoint("game_loaded");document.addEventListener("visibilitychange",()=>{document.hidden?w.end("hidden"):w.resume()});window.addEventListener("pagehide",()=>w.end("pagehide"));window.addEventListener("pageshow",()=>{document.hidden||w.resume()});ot&&ee(async()=>{const{default:i}=await import("./index-DkWc6jyV.js");return{default:i}},__vite__mapDeps([0,1,2]),import.meta.url).then(({default:i})=>{we=i;for(const e of de.splice(0))be(e);i.lifecycles.onQuit(()=>w.end("quit"))}).catch(()=>{de.length=0});const ia=[{id:"campaign",label:"Campaign",icon:"⊙"},{id:"armory",label:"Armory",icon:"▤"},{id:"simulator",label:"Simulator",icon:"◈"}],na=[{x:32,z:48},{x:63,z:33},{x:46,z:72},{x:72,z:62}],se=lt.role==="development",F=new pt(mt(),ut({library:gt,settings:ft,tuning:Qe}),se?"draft":"live"),ra=!1;async function oa(i,e="campaign",a){let t=a??(ve()?await F.refresh():F.current),{library:s,settings:r}=t;const u=Wt();i.toggleAttribute("data-rundot-hosted",u),u&&await dt().catch(o=>console.warn("RUN host layout unavailable",o));const c=await Se.open(Dt(),t);let m=s.campaigns.filter(o=>o.levels.length&&o.published!==!1);const d=document.createElement("main");d.className="ship-app",d.innerHTML=`<header class="campaign-heading" data-heading></header><div class="ship-scene" data-scene></div>
    <div class="ship-panel" data-panel></div><p class="campaign-error ship-error" data-error role="alert" hidden></p>
    <nav class="ship-nav" aria-label="Ship stations">${ia.map(o=>`<button type="button" data-station="${o.id}"><span aria-hidden="true">${o.icon}</span>${o.label}</button>`).join("")}</nav>
    <dialog aria-label="Abandon campaign" data-abandon></dialog>`;const p=document.createElement("div");p.hidden=!0,i.replaceChildren(d,p),Z.setContext("ui");const l=o=>d.querySelector(o),n=new ta(l("[data-scene]")),f=l("[data-panel]"),T=l("[data-heading]"),$=l("[data-error]"),M=l("[data-abandon]"),b=()=>c.save;let E=e==="armory"?"armory":"campaign",x=0,z=-1,D=!1,V;function ct(o){w.event("navigation_error",{stage:"ship_action"}),$.hidden=!1,$.textContent=Je(o)}async function I(o){if(!D){D=!0,d.setAttribute("aria-busy","true"),$.hidden=!0;try{await o()}catch(h){U(),ct(h)}finally{D=!1,d.removeAttribute("aria-busy")}}}function le(o,h,g=""){T.innerHTML=`<div><p>${P(se&&!a?`Development · saved team draft · ${h}`:h)}</p><h1>${P(o)}</h1></div>${g}`}function $e(){const o=b(),h=o.run;if(!h){const v=m[x];if(!v){f.innerHTML="<p>No campaigns available</p>";return}const _=ye(o,v),N=v.rewards?.map(te).join(", ");f.innerHTML=`<section class="campaign-block"><div class="campaign-between"><h2>${P(v.planet??v.name)}</h2><span class="campaign-status">${_}</span></div>
        ${N?`<p>Equipment reward <strong>${P(N)}</strong></p>`:""}
        <p class="campaign-muted">${v.levels.length} missions · ${v.army.count} minimum troops</p>
        <p class="campaign-hint" aria-live="polite">${_==="Available"?"Select a planet to begin its campaign.":"This campaign is closed."}</p></section>`;return}const{campaign:g}=K(o,t),S=Ue(t,g)[x];if(!S)return;const y=x<h.index?"Completed":x===h.index?"Ready":"Locked";f.innerHTML=`<section class="campaign-block"><div class="campaign-between"><h2>${P(S.name)}</h2><span class="campaign-status">${y}</span></div>
      ${_e([["Level",`${x+1} / ${h.levelIds.length}`],["Enemies",Ct(S)],["Victory",C(S.victoryPayout??je(r).victoryPayout)]])}
      <p class="campaign-hint" aria-live="polite">${y==="Ready"?z===x?"Select this site again to open deployment.":"Select the ready site to prepare for battle.":y==="Locked"?"Complete earlier missions to reach this site.":"This mission has been accepted."}</p></section>
      <button type="button" class="danger" data-action="abandon">Abandon campaign</button>`}function U(){const o=b().run;for(const h of d.querySelectorAll("[data-station]"))h.setAttribute("aria-pressed",String(h.dataset.station===E));if(d.dataset.stationView=E,E==="armory"){le("Activated abilities","Ship · Armory",`<span class="campaign-money">${C(b().army.credits)}</span>`),n.show(E,[],void 0,()=>{}),f.innerHTML=`<div class="armory-list">${Ie.map(h=>{const g=b().abilities.includes(h.id),S=$t(r.armoryPrices,h.id);return`<article class="campaign-block armory-offer"><div><h2>${te(h.id)}</h2><p class="campaign-muted">${h.description}</p></div>
          ${g?'<span class="campaign-status">Unlocked</span>':`<button type="button" data-unlock="${h.id}" aria-label="Unlock ${te(h.id)} for ${C(S)}" ${vt(b(),h.id,r.armoryPrices)!==null?"":"disabled"}>${C(S)}</button>`}</article>`}).join("")}</div>${o?.index?"":'<p class="campaign-muted">Purchases open between missions.</p>'}`,w.view("armory");return}if(o){const{campaign:h}=K(b(),t),g=Ue(t,h),S=(h.appearance??Oe).ground;le(h.planet??h.name,"Ship · Mission sites"),x=Math.min(x,g.length-1),n.show(E,g.map((y,v)=>{const _=y.site??na[v]??{x:23+v*23%55,z:26+v*17%50};return{x:_.x,y:_.z,label:y.name,color:v===o.index?"#b1fff2":S,status:v===o.index?"Ready":v<o.index?"Completed":"Locked",selected:v===x}}),S,Ce)}else le("Choose a planet","Ship · Command bridge"),x=Math.max(0,Math.min(x,m.length-1)),n.show(E,m.map((h,g)=>({label:h.planet??h.name,status:ye(b(),h),color:(h.appearance??Oe).ground,x:m.length===1?50:19+g%4*(62/(Math.min(4,m.length)-1)),y:35+Math.floor(g/4)*26+(g%2?0:15),selected:g===x})),void 0,Ce);$e(),o?w.view("mission_select",{campaign_id:o.campaignId,mission_index:o.index+1}):(w.view("planet_select"),w.checkpoint("campaign_screen_viewed"))}function Ce(o){if(D)return;const h=z===o;x=z=o,n.focus(o,!b().run),$e();const g=b().run;!h&&(g||ra)||(g&&o===g.index?I(async()=>{w.checkpoint("mission_selected",{campaign_id:g.campaignId,mission_id:g.levelIds[o],mission_index:o+1}),await n.approach(o),await Me()}):!g&&ye(b(),m[o])==="Available"&&I(async()=>{const S=m[o];w.checkpoint("planet_selected",{campaign_id:S.id});const y=Ge();await c.commit(v=>yt(v,t,S,y),y),await n.approach(o),x=0,z=-1,U(),l('.site-target[aria-pressed="true"]')?.focus({preventScroll:!0})}))}function Ee(){n.suspend(),d.hidden=!0,p.hidden=!1}function H(o=E,h=!1){V?.(),V=void 0,p.replaceChildren(),p.hidden=!0,d.hidden=!1,n.resume(),E=o,Z.setContext("ui"),h&&(x=b().run?.index??0,z=-1),U()}async function ke(){const{mountSandbox:o}=await ee(async()=>{const{mountSandbox:h}=await import("./main-B0nmsMld.js");return{mountSandbox:h}},__vite__mapDeps([3,4,5,1,6,7,8,9,10,11,12,13,14]),import.meta.url);Ee();try{V=await o(p,{unlocks:Re(b()),back:()=>H()}),w.view("simulator")}catch(h){throw H(),h}}async function Me(o){const[{mountMissionBattle:h},g]=await Promise.all([ee(()=>import("./mission-battle-DWCyZBc4.js"),__vite__mapDeps([15,6,10,11,7,12,13,16,17,18,19]),import.meta.url),Vt(),ee(()=>import("./rundot-storage-DUmcGS3a.js"),__vite__mapDeps([4,5,1,6,7]),import.meta.url)]),S=kt[g],y=Et(S),v=b(),{run:_,campaign:N,level:he,finale:Ve}=K(v,t),O={campaign_id:N.id,mission_id:he.id,mission_index:_.index+1},Le=`${N.planet??N.name} · Level ${_.index+1} of ${_.levelIds.length}`,Te=structuredClone(o??_.plan);let Pe=v.revision;const Y=k=>{if(k.revision!==Pe)throw new Error("The mission checkpoint changed. Return to the Ship and reopen the mission.")};V?.(),V=void 0,Ee();try{V=h(p,{level:bt(he,N),plan:Te,army:v.army,settings:r,tuning:Qe,heading:Le,controlStyle:At(y)?y:r.touchControlStyles[g],onStarted:()=>{w.view("mission",O),w.checkpoint("mission_started",O)},onStartFailed:()=>w.event("navigation_error",{...O,stage:"deploy_army"}),onControlStyleChange:k=>Mt(S,k),rules:{finale:Ve,payout:he.victoryPayout??je(r).victoryPayout,nextTruck:v.nextTruck,unlocks:[...Re(v)]},savePlan:async k=>{const pe=b();if(Y(pe),JSON.stringify(k)===JSON.stringify(pe.run?.plan))return;Pe=(await c.commit(Q=>(Y(Q),wt(Q,_.id,_.index,k)))).revision},leave:()=>H("campaign",!0),finish(k,pe,B){w.view("mission_results",O),w.event("mission_finished",{...O,outcome:k.outcome}),Z.setContext("ui");const Q=Ge();B.innerHTML=Kt(k,Le,Ve);const me=B.querySelector("[data-report-error]"),ue=[...B.querySelectorAll("[data-report-action]")];B.onclick=async fe=>{const ge=fe.target.closest("[data-report-action]");if(!(!ge||ge.disabled)){ue.forEach(q=>{q.disabled=!0}),me.hidden=!0;try{if(ge.dataset.reportAction==="retry"){Y(b()),await Me(Te);return}const{victory:q}=Ne(v,t,_.id,_.index,k);if(await c.commit(X=>(Y(X),Ne(X,t,_.id,_.index,k).next),Q),!q){H("armory",!0);return}V?.(),V=void 0,p.innerHTML=Jt(q,b().army.soldiers.length,b().army.credits),w.view("campaign_victory",{campaign_id:N.id}),Z.setContext("ui"),p.querySelector("[data-return]").onclick=()=>H("campaign",!0)}catch(q){me.textContent=Je(q),me.hidden=!1,ue.forEach(X=>{X.disabled=!1})}}},ue.find(fe=>fe.classList.contains("primary"))?.focus({preventScroll:!0})}}),w.view("deployment",O),w.checkpoint("deployment_viewed",O),p.querySelector("[data-deploy]")?.focus({preventScroll:!0})}catch(k){throw H("campaign",!0),k}}d.addEventListener("click",o=>{const h=o.target.closest("button");if(!h||h.disabled||D)return;const g=h.dataset.station;if(g==="simulator"){I(ke);return}if(g==="campaign"&&!a&&ve()){I(async()=>{t=await F.refresh(),{library:s,settings:r}=t,c.replaceContent(t),m=s.campaigns.filter(y=>y.levels.length&&y.published!==!1),E="campaign",x=0,z=-1,U(),F.error&&($.hidden=!1,$.textContent=se?`Could not refresh the saved team draft: ${F.error} Keeping available content; select Campaign to retry.`:"Could not refresh live content. Keeping available content; select Campaign to retry.")});return}(g==="campaign"||g==="armory")&&g!==E&&(E=g,z=-1,$.hidden=!0,U());const S=Ie.find(y=>y.id===h.dataset.unlock);if(S&&I(async()=>{await c.commit(y=>xt(y,S.id,r.armoryPrices)),U(),l('[data-station="campaign"]').focus({preventScroll:!0})}),h.dataset.action==="abandon"){const{campaign:y,run:v}=K(b(),t);M.innerHTML=`<h2>Abandon ${P(y.planet??y.name)}?</h2><p>This ends the current run. You can start again from the first mission.</p>
        <button type="button" class="primary" data-keep autofocus>Keep campaign</button><button type="button" class="danger" data-confirm>Abandon campaign</button>`,M.querySelector("[data-keep]").onclick=()=>M.close(),M.querySelector("[data-confirm]").onclick=()=>{M.close(),I(async()=>{await c.commit(_=>{if(_.run?.id!==v.id)throw new Error("This campaign has changed.");return St(_)}),x=Math.max(0,m.indexOf(y)),z=-1,U()})},M.showModal()}});const Ae=o=>{o.persisted||(V?.(),n.dispose())};if(window.addEventListener("pagehide",Ae,{once:!0}),U(),!a&&F.error&&ve()){$.hidden=!1,$.textContent=se?`Saved team draft could not load: ${F.error} Using bundled or previously loaded content. `:"Live content could not load. Using available content. ";const o=document.createElement("button");o.textContent="Retry",o.onclick=()=>{n.dispose(),oa(i,e)},$.append(o)}return e==="simulator"?I(ke):l('[aria-pressed="true"][data-station]')?.focus({preventScroll:!0}),()=>{window.removeEventListener("pagehide",Ae),V?.(),n.dispose()}}function Je(i){return i instanceof Error?i.message:String(i)}export{oa as mountShip};
