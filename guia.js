/* global $, $$, SP, DADOS, N, NOMES, store */
// Aba "Navios e relíquias": comparação por nível e raridade, onde caem as partes dos lendários e a coleção de relíquias.
(() => {
  const RAR = { comum: ['Comum', '#8a8f98'], incomum: ['Incomum', '#3f9a5a'], raro: ['Raro', '#3b7dd8'], epico: ['Épico', '#a873dd'], lendario: ['Lendário', '#e08a2c'], mitico: ['Mítico', '#e0565a'] };
  const EFEITO = { ouro: 'ouro', xp: 'XP', peso: 'peso no baú', alcance: 'alcance', defesa: 'dano do mar', ataque: 'dano', rede: 'peixes por lance',
    'eventos-raros': 'eventos raros', 'chance-de-mapa': 'chance de mapa', 'chance-de-reliquia': 'chance de relíquia' };
  const MAR = { polvora: 'Pólvora', brumas: 'Brumas', corais: 'Corais' };
  const NAVIO = Object.fromEntries(DADOS.navios.map(([id, grupo, nome, bordada, casco, cad, defesa, fixo]) => [id, { id, grupo, nome, bordada, casco, cad, defesa, fixo }]));
  const ZONA = Object.fromEntries(DADOS.zonas.map(([id, mar, p]) => [id, { mar, p }]));
  const dec = (v, n = 1) => v.toLocaleString('pt-BR', { maximumFractionDigits: n });
  const selo = r => `<b style="color:${RAR[r][1]}">${RAR[r][0]}</b>`;
  const faixaDe = m => DADOS.carta.find(([, a, b]) => m >= a && m <= b)[0];
  const limites = n => n.fixo ? [n.fixo, n.fixo] : n.grupo === 'Lendários' ? [88, 100] : n.id === 'bergantim-real' ? [88, 96] : [0, 100];

  // nível: regra do jogo (+2% por nível até o 30, +1% depois)
  const fNivel = n => { const r = DADOS.nivel; return 1 + r.bordada * Math.min(n - 1, r.teto - 1) + r.bordadaDepois * Math.max(0, n - r.teto); };
  // raridade: o jogo não publica a conta; medida em cascos reais (bateu em 5 navios): de 0,85 na pontuação 0 até 1,01 na 100
  const fRar = m => .85 + .0016 * m;

  const L = { a: null, b: null };
  function meuCasco(id) {
    const c = N?.cascos?.[id], nav = NAVIO[id];
    if (!c || !nav) return null;
    const pts = N.multiplicadoresDosCascos?.[id];
    return { bordada: c.bordada, casco: c.casco, cad: c.cadenciaMs, nivel: c.nivelDoCasco?.nivel || c.nivelDoCasco || 1, pts: pts ?? (nav.fixo || limites(nav)[0]), tenho: pts != null };
  }
  function lado(id, nivel, pts) {
    const n = NAVIO[id], k = fNivel(nivel) * fRar(pts), m = meuCasco(id);
    const base = { bordada: n.bordada * k, casco: n.casco * k, cad: n.cad };
    const meu = m && (m.tenho || n.grupo === 'Lendários') ? (() => { const r = k / (fNivel(m.nivel) * fRar(m.pts)); return { bordada: m.bordada * r, casco: m.casco * r, cad: m.cad || n.cad }; })() : null;
    return { n, base, meu };
  }
  const dps = x => x.bordada / (x.cad / 1000);
  function difer(a, b) { const p = 100 * (b / a - 1); return `<span class="${p > .05 ? 'ok' : p < -.05 ? 'falta' : 'suave'}">${p > 0 ? '+' : ''}${dec(p)}%</span>`; }

  function seletor(k, rotulo) {
    const grupos = [...new Set(DADOS.navios.map(n => n[1]))];
    const v = L[k], [min, max] = limites(NAVIO[v.id]);
    $('#g' + k.toUpperCase()).innerHTML = `<b>${rotulo}</b><select data-c="id">${grupos.map(g => `<optgroup label="${g}">${DADOS.navios.filter(n => n[1] === g).map(n =>
      `<option value="${n[0]}"${n[0] === v.id ? ' selected' : ''}>${N?.multiplicadoresDosCascos?.[n[0]] != null ? '✔ ' : ''}${SP.esc(n[2])}</option>`).join('')}</optgroup>`).join('')}</select>` +
      `<label>nível <input type="number" data-c="nivel" min="1" max="1000" value="${v.nivel}" style="width:90px"></label>` +
      `<label>raridade <input type="number" data-c="pts" min="${min}" max="${max}" value="${v.pts}"${min === max ? ' disabled' : ''} style="width:80px"></label> <span>${selo(faixaDe(v.pts))}</span> <span class="suave">(${min === max ? 'fixa' : `${min} a ${max}`})</span>`;
    for (const el of $('#g' + k.toUpperCase()).querySelectorAll('[data-c]')) el.onchange = () => {
      const c = el.dataset.c;
      if (c === 'id') {
        v.id = el.value;
        const [mi, ma] = limites(NAVIO[v.id]), m = meuCasco(v.id);
        v.pts = m?.tenho ? m.pts : Math.min(ma, Math.max(mi, v.pts));
      } else {
        const [mi, ma] = c === 'nivel' ? [1, DADOS.nivel.tetoDoJogador] : limites(NAVIO[v.id]);
        v[c] = Math.min(ma, Math.max(mi, Math.round(+el.value) || mi));
      }
      store.set({ guia: L });
      renderComparar();
    };
  }
  function renderComparar() {
    seletor('a', 'Navio A'); seletor('b', 'Navio B');
    const A = lado(L.a.id, L.a.nivel, L.a.pts), B = lado(L.b.id, L.b.nivel, L.b.pts);
    const comMeus = A.meu && B.meu, x = comMeus ? A.meu : A.base, y = comMeus ? B.meu : B.base;
    const luta = (v, n) => Math.sqrt(dps(v) * v.casco * n.defesa);
    const lin = (r, a, b, n = 0) => `<tr><td>${r}</td><td class="n">${dec(a, n)}</td><td class="n">${dec(b, n)}</td><td class="n">${difer(a, b)}</td></tr>`;
    $('#gComp').innerHTML = `<thead><tr><th>${comMeus ? 'Com os seus bônus' : 'Valores de base'}</th><th class="n">A · ${SP.esc(A.n.nome)}</th><th class="n">B · ${SP.esc(B.n.nome)}</th><th class="n">B em relação a A</th></tr></thead><tbody>` +
      lin('Bordada', x.bordada, y.bordada) + lin('Dano por segundo', dps(x), dps(y)) + lin('Casco', x.casco, y.casco) +
      `<tr><td>Força de luta <span class="suave">(dano × casco × defesa)</span></td><td></td><td></td><td class="n">${difer(luta(x, A.n), luta(y, B.n))}</td></tr></tbody>`;
    const [min, max] = limites(A.n);
    const cab = DADOS.carta.filter(([, a, b]) => b >= min && a <= max), tot = cab.reduce((s, c) => s + c[3], 0);
    const melhor = cab.filter(c => c[1] > L.a.pts).reduce((s, c) => s + c[3], 0);
    $('#gCarta').innerHTML = `<div class="chips" style="margin-top:12px"><span class="suave">🔮 Carta do Astrólogo no navio A:</span>` + (min === max ? '<span>não funciona neste navio (raridade fixa).</span>'
      : cab.map(c => `<span class="chip">${selo(c[0])} ${dec(100 * c[3] / tot, 2)}%</span>`).join('') +
        (melhor ? `<span>subir de faixa: <b>${dec(100 * melhor / tot, 2)}%</b> por carta (a nova vale mesmo se for pior)</span>` : '<span>já está na faixa mais alta.</span>')) + '</div>';
    $('#gNota').textContent = (comMeus ? 'Usa os números do seu Estaleiro: o navio que você já aprimorou entra com o aprimoramento dele. ' : 'Sem melhorias, talentos nem relíquias: um dos dois não está na sua frota. ') +
      `O efeito da raridade foi medido em navios reais, porque o jogo não publica a conta: vá pelo percentual. Dados do jogo de ${DADOS.em}.`;
  }

  function renderLendarios() {
    const tem = new Set(N?.forjados || []);
    const umEm = p => `1 em ${SP.fmtN(Math.round(1 / p))}`;
    $('#gLend').innerHTML = '<thead><tr><th>Zona</th><th>Navio</th><th class="n">Peça (caça)</th><th class="n">Planta (pesca)</th><th class="n">DPS</th><th class="n">Casco</th><th class="n">Carga</th><th class="n">Alcance</th><th>Habilidade</th></tr></thead><tbody>' +
      [...DADOS.lendarios].sort((a, b) => ZONA[a.zona].p - ZONA[b.zona].p).map(l => {
        const n = NAVIO[l.id];
        return `<tr><td>P${ZONA[l.zona].p} · ${SP.esc(SP.nomeZona(l.zona))}</td><td><b>${SP.esc(n.nome)}</b>${tem.has(l.id) ? ' <span class="ok">✔ forjado</span>' : ''}</td>` +
          `<td class="n" title="${SP.esc(SP.nomeItem(l.itemPeca, NOMES))}">${dec(100 * l.peca, 2)}% · ${umEm(l.peca)}</td><td class="n">${umEm(l.planta)}</td>` +
          `<td class="n">${dec(dps(n))}</td><td class="n">${n.casco}</td><td class="n">${SP.fmtN(l.peso)} · ${l.lugares} lug.</td><td class="n">${dec(l.alcance / 1000)} km</td><td>${SP.esc(l.habilidade)}</td></tr>`;
      }).join('') + '</tbody>';
  }

  // ---------- relíquias ----------
  let MINHAS = null, SOMAS = null, lidasEm = 0;
  const valor = (ef, v) => ef === 'alcance' ? `+${SP.fmtN(Math.round(v))} m` : `${ef === 'defesa' ? '−' : '+'}${dec(100 * v)}%`;
  async function lerReliquias() {
    if (Date.now() - lidasEm < 5 * 60e3) return;
    lidasEm = Date.now();
    try {
      const r = await fetch(SP.API + '/eu/reliquias', { credentials: 'include' });
      if (!r.ok) throw 0;
      const j = await r.json();
      if (!Array.isArray(j.reliquias)) throw 0;
      MINHAS = Object.fromEntries(j.reliquias.map(x => [x.id, x])); SOMAS = j.totais || {};
      $('#gRelMsg').textContent = '';
    } catch { lidasEm = 0; $('#gRelMsg').textContent = 'Não consegui ler a sua coleção: entre no jogo e abra esta aba de novo.'; }
    renderReliquias();
  }
  function renderReliquias() {
    const ef = $('#gEfeito').value, zn = $('#gZona').value, falta = $('#gFalta').checked;
    // o bônus cresce com a zona; dá para medir o fator nas zonas em que você já tem alguma (cada nível soma 50% do valor do nível 1)
    const fator = {};
    for (const [id, z, , , , base] of DADOS.reliquias) { const m = MINHAS?.[id]; if (m?.buff > 0) fator[z] = m.buff / (base * (1 + .5 * (m.nivel - 1))); }
    const ordem = Object.keys(RAR);
    const lista = DADOS.reliquias.filter(([id, z, , , e]) => (!ef || e === ef) && (!zn || z === zn) && !(falta && MINHAS?.[id]))
      .sort((a, b) => (zn ? 0 : ordem.indexOf(a[2]) - ordem.indexOf(b[2])) || ZONA[a[1]].p - ZONA[b[1]].p || ordem.indexOf(a[2]) - ordem.indexOf(b[2]));
    $('#gSoma').innerHTML = MINHAS ? `<span class="chip"><b>${Object.keys(MINHAS).length}</b> de 144</span>` + Object.entries(SOMAS).filter(([, v]) => v > 0)
      .map(([k, v]) => `<span class="chip">${EFEITO[k] || k} <b>${valor(k, v)}</b> <span class="suave">teto ${valor(k, DADOS.tetoReliquia[k] || 0)}</span></span>`).join('') : '';
    $('#gRel').innerHTML = '<thead><tr><th>Relíquia</th><th>Raridade</th><th>Zona</th><th>Bônus no nível 1</th><th>Você tem</th></tr></thead><tbody>' + (lista.map(([id, z, r, nome, e, base]) => {
      const m = MINHAS?.[id], v = base * (fator[z] || 1);
      return `<tr><td><b>${SP.esc(nome)}</b></td><td>${selo(r)}</td><td>P${ZONA[z].p} · ${SP.esc(SP.nomeZona(z))} <span class="suave">${MAR[ZONA[z].mar]}</span></td>` +
        `<td>${valor(e, v)} ${EFEITO[e]}${fator[z] ? '' : ' <span class="suave">(base; no jogo pode ser maior)</span>'}</td>` +
        `<td>${m ? `<span class="ok">✔ nível ${m.nivel}</span> · ${valor(e, m.buff)}${m.replicas ? ` · ${m.replicas} réplica(s)` : ''}` : MINHAS ? '<span class="suave">falta</span>' : '—'}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="suave">Nenhuma relíquia com esse filtro.</td></tr>') + '</tbody>';
  }

  let montada = false;
  async function abrir() {
    if (!montada) {
      montada = true;
      $('#gEfeito').innerHTML = '<option value="">todos</option>' + Object.entries(EFEITO).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
      $('#gZona').innerHTML = '<option value="">todas</option>' + DADOS.zonas.map(([z, , p]) => `<option value="${z}">P${p} · ${SP.esc(SP.nomeZona(z))}</option>`).join('');
      for (const s of ['#gEfeito', '#gZona', '#gFalta']) $(s).onchange = renderReliquias;
    }
    if (!L.a) {
      const g = (await store.get('guia')).guia, ok = x => x && NAVIO[x.id];
      // começa com o seu navio de maior nível contra a Caravela, no mesmo nível
      const meus = Object.keys(N?.multiplicadoresDosCascos || {}).filter(id => NAVIO[id] && meuCasco(id)).sort((x, y) => meuCasco(y).nivel - meuCasco(x).nivel);
      const m = meus[0] ? meuCasco(meus[0]) : { nivel: 100, pts: 50 };
      L.a = ok(g?.a) ? g.a : { id: meus[0] || 'mare-cheia', nivel: m.nivel, pts: m.pts };
      L.b = ok(g?.b) ? g.b : { id: 'caravela-estrelas', nivel: m.nivel, pts: 97 };
    }
    renderComparar(); renderLendarios(); renderReliquias();
    lerReliquias();
  }
  $('nav button[data-aba="guia"]').addEventListener('click', abrir);
  if (location.hash === '#guia') setTimeout(abrir, 800);   // espera o painel ler o retrato do navio
})();
