/* Nanhe Kadam Public School — public runtime configuration. No credentials belong here. */
(() => {
  const base = new URL('.', document.currentScript?.src || location.href);
  const asset = (path) => new URL(`../assets/${path}`, base).href;
  // Add up to four HTTPS Worker origins here; they contain no credentials or account tokens.
  const configuredBackupOrigins = [];
  const injectedBackupOrigins = Array.isArray(window.NKPS_FAILOVER_ORIGINS) ? window.NKPS_FAILOVER_ORIGINS : [];
  const backupOrigins = [...configuredBackupOrigins, ...injectedBackupOrigins].filter(v => typeof v === 'string' && /^https:\/\//.test(v)).slice(0, 4);
  window.NKPS_CONFIG = Object.freeze({
    school: Object.freeze({ name: 'Nanhe Kadam Public School', location: 'Bihar Sharif, Nalanda', session: '2026–27' }),
    apiOrigins: Object.freeze([location.origin, ...backupOrigins].slice(0, 5)),
    failoverOrder: Object.freeze(['primary-worker','backup-worker-1','backup-worker-2','backup-worker-3','backup-worker-4','public-r2-snapshot','offline-demo']),
    // Set the public Turnstile site key and a publicly readable signed snapshot URL only if needed.
    turnstileSiteKey: '',
    publicSnapshotUrl: '',
    assets: Object.freeze({
      campus: asset('models/campus_island.glb'),
      montessori: asset('models/montessori_island.glb'),
      admissions: asset('models/admissions_rocket.glb'),
      cloud: asset('textures/cloud_sprite.png'),
      cards: Object.freeze({
        playgroup: asset('cards/playgroup.png'), nursery: asset('cards/nursery.png'), lkg: asset('cards/lkg.png'),
        smartClass: asset('cards/smart_class.png'), ukg: asset('cards/ukg.png'), primaryWing: asset('cards/primary_wing.png'),
        playArena: asset('cards/play_arena.png'), gpsTransport: asset('cards/gps_transport.png')
      })
    }),
    worlds: Object.freeze([
      Object.freeze({ id: 'campus', label: 'Campus Island', model: 'campus', width: 10.8 }),
      Object.freeze({ id: 'montessori', label: 'Montessori and STEM', model: 'montessori', width: 8.8 }),
      Object.freeze({ id: 'admissions', label: 'Admissions Launchpad', model: 'admissions', width: 8.8 })
    ]),
    classes: Object.freeze(['Playgroup', 'Nursery', 'LKG', 'UKG', 'Primary Wing Class 1–5', 'Smart Class']),
    sessions: Object.freeze(['2026–27', '2027–28']),
    theme: Object.freeze({ sunset: '#f7d9c6', night: '#111530', amber: '#e58d38' }),
    rendering: Object.freeze({ maxDpr: 2, mobileDpr: 1.5, bloomStrengthDay: .24, bloomStrengthNight: .82, bloomRadius: .62, bloomThreshold: .76, transitionMs: 1250 })
  });
})();