/* High-refresh Three.js campus renderer. WebGL cadence follows the display; 120 FPS is a target, never a device guarantee. */
(() => {
  'use strict';
  const CFG = window.NKPS_CONFIG;
  const canvas = document.querySelector('#hero-3d-canvas');
  if (!canvas || !CFG) return;
  const state = { ready:false, night:0, nightTarget:0, world:0, time:0, deltaMs:0, last:0, frames:0, fpsStamp:0, fps:0, transitionAt:0, transition:false, dpr:1, lastAdapt:0 };
  const windClock = { value:0 };
  const fireflyData = [];
  let THREE, renderer, composer, camera, controls, scene, worldsRoot, skyMaterial, cloudMaterial, bloomPass, mistPass, fireflies, starField, directional, hemisphere, nightPoint, gltfLoader, worldGroups=[];
  let envTarget, cloudTexture, resizeObserver;

  function installImportMap() {
    if (document.querySelector('script[type="importmap"]')) return Promise.resolve();
    const map = document.createElement('script');
    map.type = 'importmap';
    map.textContent = JSON.stringify({imports:{
      three:'https://cdn.jsdelivr.net/npm/three@0.165.0/build/three.module.js',
      'three/addons/':'https://cdn.jsdelivr.net/npm/three@0.165.0/examples/jsm/'
    }});
    document.head.appendChild(map);
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
  async function loadModules() {
    await installImportMap();
    const [core, room, loader, orbit, composerModule, renderModule, bloomModule, shaderPassModule] = await Promise.all([
      import('three'),
      import('three/addons/environments/RoomEnvironment.js'),
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/controls/OrbitControls.js'),
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/ShaderPass.js')
    ]);
    return {THREE:core, RoomEnvironment:room.RoomEnvironment, GLTFLoader:loader.GLTFLoader, OrbitControls:orbit.OrbitControls,
      EffectComposer:composerModule.EffectComposer, RenderPass:renderModule.RenderPass, UnrealBloomPass:bloomModule.UnrealBloomPass, ShaderPass:shaderPassModule.ShaderPass};
  }
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  function istHour() { try { return Number(new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',hour12:false}).format(new Date())); } catch { return new Date().getHours(); } }

  function createAtmosphere(THREE) {
    const skyGeo = new THREE.SphereGeometry(110,64,40);
    skyMaterial = new THREE.ShaderMaterial({
      vertexShader:window.NKPS_SHADERS.skyVertex, fragmentShader:window.NKPS_SHADERS.skyFragment,
      uniforms:{uNight:{value:state.night},uTime:{value:0},uSunsetTop:{value:new THREE.Color('#e8a6a1')},uSunsetHorizon:{value:new THREE.Color('#f7d9c6')},uTwilightTop:{value:new THREE.Color('#111530')},uTwilightHorizon:{value:new THREE.Color('#30304f')}},
      side:THREE.BackSide,depthWrite:false,depthTest:false,toneMapped:false
    });
    const sky = new THREE.Mesh(skyGeo,skyMaterial); sky.name='NKPS_Procedural_Sunset_Twilight_Sky'; sky.renderOrder=-100;scene.add(sky);
    const cloudGeo=new THREE.PlaneGeometry(25,8,1,1);
    cloudMaterial=new THREE.ShaderMaterial({vertexShader:window.NKPS_SHADERS.cloudVertex,fragmentShader:window.NKPS_SHADERS.cloudFragment,
      uniforms:{uCloudMap:{value:null},uTime:{value:0},uNight:{value:state.night},uOpacity:{value:.68}},transparent:true,depthWrite:false,side:THREE.DoubleSide,toneMapped:false});
    for(let i=0;i<3;i++){const cloud=new THREE.Mesh(cloudGeo,cloudMaterial);cloud.name=`NKPS_Volumetric_Mist_Cloud_${i}`;cloud.position.set((i-1)*12,1.3+i*.65,-8-i*2);cloud.rotation.x=-.14;cloud.scale.setScalar(1+(i%2)*.22);cloud.renderOrder=-2;scene.add(cloud)}
    new THREE.TextureLoader().load(CFG.assets.cloud, t=>{t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;cloudTexture=t;cloudMaterial.uniforms.uCloudMap.value=t},undefined,err=>console.warn('Cloud sprite unavailable; procedural shader haze remains active.',err));
  }
  function createLighting(THREE) {
    hemisphere=new THREE.HemisphereLight('#ffe9dc','#765c4a',1.7);hemisphere.name='Warm_Sunset_Hemisphere';scene.add(hemisphere);
    directional=new THREE.DirectionalLight('#ffe5c1',3.1);directional.position.set(-7,12,9);directional.castShadow=true;directional.shadow.mapSize.set(1536,1536);directional.shadow.camera.left=-12;directional.shadow.camera.right=12;directional.shadow.camera.top=12;directional.shadow.camera.bottom=-12;directional.shadow.bias=-.00018;directional.name='Golden_Hour_Key_Light';scene.add(directional);
    nightPoint=new THREE.PointLight('#ffb35b',0,24,1.5);nightPoint.position.set(0,5,0);nightPoint.name='Night_Courtyard_Glow';scene.add(nightPoint);
    for(const [x,z] of [[-3,-1],[3,-1],[-3,2],[3,2],[0,-3]]){const p=new THREE.PointLight('#ffbd6c',0,4,2);p.position.set(x,3,z);p.name='Classroom_Window_Warm_Glow';scene.add(p);p.userData.nightIntensity=1.7}
  }
  function createParticles(THREE) {
    // Instanced emissive fireflies: no per-frame object allocation, animate through one matrix buffer.
    const geo=new THREE.SphereGeometry(.035,8,6);const mat=new THREE.MeshBasicMaterial({color:'#ffc96b',transparent:true,opacity:.92,blending:THREE.AdditiveBlending,depthWrite:false,toneMapped:false});
    fireflies=new THREE.InstancedMesh(geo,mat,84);fireflies.name='Instanced_Night_Fireflies';fireflies.frustumCulled=false;scene.add(fireflies);
    const dummy=new THREE.Object3D();for(let i=0;i<fireflies.count;i++){fireflyData.push({x:(Math.random()-.5)*13,y:1+Math.random()*4.2,z:(Math.random()-.5)*9,phase:Math.random()*Math.PI*2,speed:.5+Math.random()*1.4,amp:.14+Math.random()*.45});dummy.position.set(0,-100,0);dummy.scale.setScalar(0);dummy.updateMatrix();fireflies.setMatrixAt(i,dummy.matrix)}fireflies.instanceMatrix.needsUpdate=true;
    const count=850,positions=new Float32Array(count*3);for(let i=0;i<count;i++){const r=42+Math.random()*40,a=Math.random()*Math.PI*2,y=-3+Math.random()*54;positions[i*3]=Math.cos(a)*r;positions[i*3+1]=y;positions[i*3+2]=Math.sin(a)*r}
    const sg=new THREE.BufferGeometry();sg.setAttribute('position',new THREE.BufferAttribute(positions,3));starField=new THREE.Points(sg,new THREE.PointsMaterial({color:'#dce5ff',size:.105,transparent:true,opacity:.88,sizeAttenuation:true,depthWrite:false,toneMapped:false}));starField.name='Twilight_Star_Field';starField.visible=false;scene.add(starField);
  }
  function injectWind(mesh) {
    const matcher=/(foliage|leaf|tree|flag)/i;if(!matcher.test(mesh.name||''))return;
    const apply=material=>{if(!material?.isMaterial)return;const m=material.clone();m.onBeforeCompile=shader=>{
      shader.uniforms.uNKPSTime=windClock;shader.uniforms.uNKPSWind={value:.19};
      shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>\n${window.NKPS_SHADERS.windVertex}`);
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed = nkpsWindDisplace(transformed, vec2(0.0, clamp(transformed.y * 0.35 + 0.5, 0.0, 1.0)));');
    };m.customProgramCacheKey=()=>`nkps-wind-${mesh.name}`;mesh.material=m;};
    if(Array.isArray(mesh.material))mesh.material.forEach(apply);else apply(mesh.material);
  }
  function prepModel(root,worldDef,THREE) {
    root.updateMatrixWorld(true);const before=new THREE.Box3().setFromObject(root);const size=before.getSize(new THREE.Vector3());const center=before.getCenter(new THREE.Vector3());
    const scale=worldDef.width/Math.max(size.x,.001);root.scale.setScalar(scale);root.updateMatrixWorld(true);
    const scaledCenter=center.multiplyScalar(scale);root.position.sub(scaledCenter);root.position.y+=.15;root.updateMatrixWorld(true);
    root.traverse(obj=>{if(obj.isMesh){obj.castShadow=true;obj.receiveShadow=true;injectWind(obj);if(/window|glass|lantern|beacon|glow/i.test(obj.name||'')){const mats=Array.isArray(obj.material)?obj.material:[obj.material];mats.forEach(m=>{if(m?.emissive){m.emissiveIntensity=Math.max(m.emissiveIntensity||0,.58);m.userData.nkpsBaseEmissive=m.emissiveIntensity}})}}});
  }
  async function loadWorlds(modules) {
    const {GLTFLoader}=modules;gltfLoader=new GLTFLoader();worldsRoot=new THREE.Group();worldsRoot.name='NKPS_World_Selector';scene.add(worldsRoot);
    const urls={campus:CFG.assets.campus,montessori:CFG.assets.montessori,admissions:CFG.assets.admissions};
    const defs=CFG.worlds;
    await Promise.all(defs.map(async(def,index)=>{
      const group=new THREE.Group();group.name=`World_${def.id}`;group.visible=index===0;worldsRoot.add(group);worldGroups[index]=group;
      try{const gltf=await gltfLoader.loadAsync(urls[def.model]);const model=gltf.scene;prepModel(model,def,THREE);group.add(model);group.userData.loaded=true;group.userData.source=gltf;}
      catch(error){console.error(`Unable to load ${def.model} GLB`,error);group.userData.loadError=true}
    }));
  }
  function buildWorldRail() {
    const hero=document.querySelector('#hero')||document.body;const rail=document.createElement('nav');rail.id='nkps-world-rail';rail.setAttribute('aria-label','Explore school worlds');
    Object.assign(rail.style,{position:'absolute',zIndex:'4',right:'clamp(12px,2.8vw,42px)',top:'50%',transform:'translateY(-42%)',display:'grid',gap:'14px',padding:'14px 10px',borderRadius:'999px',background:'rgba(255,248,242,.25)',border:'1px solid rgba(255,255,255,.5)',backdropFilter:'blur(12px)',WebkitBackdropFilter:'blur(12px)'});
    const imageMap=[CFG.assets.cards.playArena,CFG.assets.cards.smartClass,CFG.assets.cards.gpsTransport];
    CFG.worlds.forEach((def,i)=>{const b=document.createElement('button');b.type='button';b.title=def.label;b.setAttribute('aria-label',`Show ${def.label}`);b.dataset.world=String(i);
      Object.assign(b.style,{width:'clamp(48px,5.2vw,72px)',height:'clamp(48px,5.2vw,72px)',padding:'3px',borderRadius:'50%',border:'2px solid rgba(255,255,255,.96)',background:'rgba(255,255,255,.65)',boxShadow:'0 5px 18px rgba(71,43,32,.23)',cursor:'pointer',overflow:'hidden',transition:'transform .22s ease,box-shadow .22s ease'});
      const img=document.createElement('img');img.src=imageMap[i];img.alt='';Object.assign(img.style,{width:'100%',height:'100%',objectFit:'cover',borderRadius:'50%'});b.append(img);b.addEventListener('click',()=>switchWorld(i));rail.append(b)});
    hero.append(rail);updateRail();
  }
  function updateRail(){document.querySelectorAll('#nkps-world-rail button').forEach((b,i)=>{b.style.transform=i===state.world?'scale(1.12)':'scale(1)';b.style.boxShadow=i===state.world?'0 0 0 4px rgba(255,205,132,.82),0 6px 20px #4d302b55':'0 5px 18px rgba(71,43,32,.23)'})}
  function switchWorld(index) {
    if(!worldGroups[index]||index===state.world)return;worldGroups.forEach((g,i)=>g.visible=i===index);state.world=index;updateRail();
    state.transition=true;state.transitionAt=performance.now();if(mistPass){mistPass.enabled=true;mistPass.uniforms.uProgress.value=0}
    window.dispatchEvent(new CustomEvent('nkps:world',{detail:index}));
  }
  function setNight(value) { state.nightTarget=value?1:0;document.body.classList.toggle('night',!!value);const button=document.querySelector('#themeToggle');if(button){button.setAttribute('aria-pressed',String(!!value));button.title=value?'Switch to golden sunset':'Switch to night twilight'} }
  function toggleNight(){setNight(state.nightTarget<.5)}
  function attachControls(OrbitControls,THREE) {
    controls=new OrbitControls(camera,canvas);controls.enableDamping=true;controls.dampingFactor=.055;controls.enablePan=false;controls.minDistance=11;controls.maxDistance=31;controls.minPolarAngle=.55;controls.maxPolarAngle=1.48;controls.target.set(0,.6,0);controls.autoRotate=false;controls.autoRotateSpeed=.32;
    canvas.addEventListener('dblclick',()=>{controls.target.set(0,.6,0);camera.position.set(innerWidth<768?0:9,8,18);controls.update()});
    document.querySelector('#themeToggle')?.addEventListener('click',toggleNight);
    window.addEventListener('nkps:world',event=>{const idx=Number(event.detail);if(Number.isInteger(idx)&&idx>=0&&idx<worldGroups.length)switchWorld(idx)});
    const menu=document.querySelector('#menuToggle');menu?.addEventListener('click',()=>document.querySelector('#programs')?.scrollIntoView({behavior:reduceMotion?'auto':'smooth'}));
  }
  function addMistPass(ShaderPass) {
    mistPass=new ShaderPass({uniforms:{tDiffuse:{value:null},uProgress:{value:1},uTime:{value:0}},vertexShader:'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',fragmentShader:window.NKPS_SHADERS.mistWipeFragment});mistPass.enabled=false;composer.addPass(mistPass);
  }
  function resize() {
    if(!renderer||!camera)return;const w=Math.max(1,canvas.clientWidth||innerWidth),h=Math.max(1,canvas.clientHeight||innerHeight);
    const maxDpr=innerWidth<768?CFG.rendering.mobileDpr:CFG.rendering.maxDpr;state.dpr=Math.min(devicePixelRatio||1,maxDpr);renderer.setPixelRatio(state.dpr);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();composer?.setSize(w,h);
    if(bloomPass)bloomPass.setSize(w,h);
  }
  function animateParticles(t,THREE) {
    if(fireflies){const dummy=new THREE.Object3D();for(let i=0;i<fireflyData.length;i++){const p=fireflyData[i];const visibility=state.night*.95;dummy.position.set(p.x+Math.sin(t*.0007+p.phase)*p.amp,p.y+Math.sin(t*.0012*p.speed+p.phase)*.32,p.z+Math.cos(t*.0008+p.phase)*p.amp);const pulse=.48+.52*Math.sin(t*.003+p.phase);dummy.scale.setScalar(.035*clamp(visibility*pulse,0,1));dummy.updateMatrix();fireflies.setMatrixAt(i,dummy.matrix)}fireflies.instanceMatrix.needsUpdate=true;fireflies.material.opacity=.5+.45*state.night}
    if(starField)starField.visible=state.night>.48;
  }
  function frame(now) {
    requestAnimationFrame(frame);
    if(!state.ready)return;
    const delta=state.last?now-state.last:0;state.last=now;state.deltaMs=delta;state.time+=delta*.001;windClock.value=state.time;
    const blend=clamp(delta/1350,0,1);state.night+=(state.nightTarget-state.night)*blend;
    skyMaterial.uniforms.uNight.value=state.night;skyMaterial.uniforms.uTime.value=state.time;cloudMaterial.uniforms.uNight.value=state.night;cloudMaterial.uniforms.uTime.value=state.time;
    directional.intensity=THREE.MathUtils.lerp(3.1,.32,state.night);hemisphere.intensity=THREE.MathUtils.lerp(1.7,.32,state.night);nightPoint.intensity=state.night*3.4;
    scene.traverse(o=>{if(o.isPointLight&&o.userData.nightIntensity)o.intensity=o.userData.nightIntensity*state.night});
    bloomPass.strength=THREE.MathUtils.lerp(CFG.rendering.bloomStrengthDay,CFG.rendering.bloomStrengthNight,state.night);
    if(mistPass){mistPass.uniforms.uTime.value=state.time;if(state.transition){const p=clamp((now-state.transitionAt)/CFG.rendering.transitionMs,0,1);mistPass.uniforms.uProgress.value=p;if(p>=1){state.transition=false;mistPass.enabled=false}}}
    if(worldGroups[state.world]?.userData.loaded&&!reduceMotion)worldGroups[state.world].rotation.y=Math.sin(state.time*.19)*.035;
    if(controls)controls.update();animateParticles(now,THREE);
    composer.render(delta*.001);
    state.frames++;if(now-state.fpsStamp>=500){state.fps=Math.round(state.frames*1000/Math.max(1,now-state.fpsStamp));state.frames=0;state.fpsStamp=now;const badge=document.querySelector('#fps');if(badge)badge.textContent=`${state.fps} FPS`;if(now-state.lastAdapt>2500){state.lastAdapt=now;if(state.fps<47&&state.dpr>.85){state.dpr=Math.max(.85,state.dpr-.15);renderer.setPixelRatio(state.dpr);renderer.setSize(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,false);composer.setSize(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight)}else if(state.fps>89&&state.dpr<Math.min(devicePixelRatio||1,innerWidth<768?CFG.rendering.mobileDpr:CFG.rendering.maxDpr)){state.dpr=Math.min(devicePixelRatio||1,innerWidth<768?CFG.rendering.mobileDpr:CFG.rendering.maxDpr,state.dpr+.1);renderer.setPixelRatio(state.dpr);renderer.setSize(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,false);composer.setSize(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight)}}}
  }
  async function start() {
    try {
      const modules=await loadModules();THREE=modules.THREE;window.THREE=THREE;
      renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance',stencil:false,depth:true});renderer.setPixelRatio(Math.min(devicePixelRatio||1,innerWidth<768?CFG.rendering.mobileDpr:CFG.rendering.maxDpr));renderer.setSize(canvas.clientWidth||innerWidth,canvas.clientHeight||innerHeight,false);renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.info.autoReset=true;
      scene=new THREE.Scene();scene.fog=new THREE.FogExp2('#f1c5ad',.007);createAtmosphere(THREE);createLighting(THREE);createParticles(THREE);
      camera=new THREE.PerspectiveCamera(36,(canvas.clientWidth||innerWidth)/(canvas.clientHeight||innerHeight),.1,180);camera.position.set(innerWidth<768?0:8,8,19);camera.lookAt(0,.7,0);
      // Generate a filtered studio environment and PMREM prefilter for metallic/rough PBR surfaces.
      const pmrem=new THREE.PMREMGenerator(renderer);pmrem.compileEquirectangularShader();const room=new modules.RoomEnvironment(renderer);envTarget=pmrem.fromScene(room,0.04);scene.environment=envTarget.texture;room.dispose?.();pmrem.dispose();
      composer=new modules.EffectComposer(renderer);composer.addPass(new modules.RenderPass(scene,camera));bloomPass=new modules.UnrealBloomPass(new THREE.Vector2(innerWidth,innerHeight),CFG.rendering.bloomStrengthDay,CFG.rendering.bloomRadius,CFG.rendering.bloomThreshold);composer.addPass(bloomPass);addMistPass(modules.ShaderPass);
      await loadWorlds(modules);
      attachControls(modules.OrbitControls,THREE);buildWorldRail();
      resizeObserver=new ResizeObserver(resize);resizeObserver.observe(document.querySelector('#hero')||canvas);window.addEventListener('resize',resize,{passive:true});resize();
      setNight(istHour()>=18);state.night=state.nightTarget;state.ready=true;state.fpsStamp=performance.now();
      window.NKPS_ENGINE={renderer,composer,camera,scene,controls,switchWorld,setNight,worldGroups,deltaMs:()=>state.deltaMs};
      window.dispatchEvent(new Event('nkps:engine-ready'));requestAnimationFrame(frame);
    } catch(error) {
      console.error('Three.js initialization failed; keep the CSS sunset fallback visible.',error);
      const badge=document.querySelector('#fps');if(badge)badge.textContent='3D unavailable';window.dispatchEvent(new Event('nkps:engine-fallback'));
    }
  }
  start();
})();