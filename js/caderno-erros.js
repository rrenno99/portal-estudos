// =============================================
//  CADERNO DE ERROS — registro + revisao espacada
//  Tabela: public.caderno_erros (ver sql/migration_caderno_erros.sql)
//  Depende de window._supabase e window._userId (criados no init do dashboard).
// =============================================
(function () {
  'use strict';

  // Intervalos da revisao espacada, em dias, por etapa (0..4).
  // Etapa 5 = dominado (sai da fila de revisao).
  var INTERVALOS = [1, 3, 7, 15, 30];
  var PONTOS_ACERTO = 5;
  var PONTOS_REGISTRO = 2;

  var MOTIVOS = {
    nao_sabia:     { label: 'Não sabia o conteúdo', curto: 'Não sabia' },
    confundiu:     { label: 'Confundi conceitos',   curto: 'Confundi' },
    falta_atencao: { label: 'Li errado / desatenção', curto: 'Desatenção' },
    faltou_tempo:  { label: 'Faltou tempo',         curto: 'Tempo' },
    chutou:        { label: 'Chutei (acertei ou não)', curto: 'Chute' }
  };
  var ORIGENS = {
    simulado: 'Simulado', questoes: 'Questões', prova: 'Prova anterior', aula: 'Aula', outro: 'Outro'
  };

  var estado = {
    erros: [],          // todos os erros ativos/dominados do aluno
    aba: 'hoje',        // 'hoje' | 'todos'
    filtroMateria: '',
    revelados: {},      // id -> true quando a resposta foi mostrada
    editandoId: null
  };

  // ---------- utilitarios ----------
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function ymd(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var dd = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + dd;
  }
  function hojeStr() { return ymd(new Date()); }
  function somarDias(n) { var d = new Date(); d.setDate(d.getDate() + n); return ymd(d); }
  function dataBR(s) { return s ? new Date(s + 'T00:00:00').toLocaleDateString('pt-BR') : ''; }
  function sb() { return window._supabase; }
  function uid() { return window._userId; }
  function $(id) { return document.getElementById(id); }

  function pontos(n) {
    try { if (typeof window.adicionarPontos === 'function') window.adicionarPontos(n); } catch (e) {}
  }

  // ---------- materias do plano (para o campo de materia) ----------
  async function materiasDoPlano() {
    var nomes = [];
    try {
      var plan = JSON.parse(localStorage.getItem('studyplan_plan') || 'null');
      if (plan && Array.isArray(plan.materias)) {
        plan.materias.forEach(function (m) { if (m && m.nome) nomes.push(m.nome); });
      }
    } catch (e) {}
    if (nomes.length === 0 && sb() && uid()) {
      try {
        var r = await sb().from('plano_fundo').select('dados').eq('user_id', uid()).maybeSingle();
        var mats = r.data && r.data.dados && r.data.dados.materias;
        if (Array.isArray(mats)) mats.forEach(function (m) { if (m && m.nome) nomes.push(m.nome); });
      } catch (e) {}
    }
    // inclui materias ja usadas em erros anteriores
    estado.erros.forEach(function (e) { if (nomes.indexOf(e.materia) === -1) nomes.push(e.materia); });
    return nomes;
  }

  // ---------- dados ----------
  async function carregar() {
    if (!sb() || !uid()) return;
    var r = await sb().from('caderno_erros')
      .select('*')
      .eq('user_id', uid())
      .neq('status', 'arquivado')
      .order('proxima_revisao', { ascending: true })
      .order('created_at', { ascending: false });
    if (r.error) {
      console.warn('[CadernoErros] Falha ao carregar:', r.error.message);
      estado.erros = [];
    } else {
      estado.erros = r.data || [];
    }
    render();
  }

  function paraRevisarHoje() {
    var h = hojeStr();
    return estado.erros.filter(function (e) { return e.status === 'ativo' && e.proxima_revisao <= h; });
  }

  // ---------- render ----------
  function render() {
    var card = $('cadernoErrosCard');
    if (!card) return;
    var hoje = paraRevisarHoje();
    var ativos = estado.erros.filter(function (e) { return e.status === 'ativo'; });
    var dominados = estado.erros.filter(function (e) { return e.status === 'dominado'; });

    $('ceCountHoje').textContent = hoje.length;
    $('ceCountAtivos').textContent = ativos.length;
    $('ceCountDominados').textContent = dominados.length;
    $('ceTabHojeBadge').textContent = hoje.length ? '(' + hoje.length + ')' : '';

    document.querySelectorAll('#cadernoErrosCard .ce-tab').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-aba') === estado.aba);
    });

    renderDiagnostico();

    var lista = $('ceLista');
    var filtroWrap = $('ceFiltroWrap');
    if (estado.aba === 'hoje') {
      filtroWrap.style.display = 'none';
      if (estado.erros.length === 0) {
        lista.innerHTML = vazio('Nenhum erro registrado ainda.',
          'Errou uma questão? Registre aqui com a lição que tirou dela. O erro volta para revisão em 1, 3, 7, 15 e 30 dias, até você dominar.');
      } else if (hoje.length === 0) {
        var prox = ativos[0];
        lista.innerHTML = vazio('Nada para revisar hoje. 👏',
          prox ? 'Próxima revisão: ' + dataBR(prox.proxima_revisao) + ' (' + esc(prox.materia) + ').' : 'Todos os seus erros estão dominados.');
      } else {
        lista.innerHTML = hoje.map(cardRevisao).join('');
      }
    } else {
      filtroWrap.style.display = '';
      preencherFiltro();
      var itens = estado.erros.filter(function (e) {
        return !estado.filtroMateria || e.materia === estado.filtroMateria;
      });
      lista.innerHTML = itens.length ? itens.map(linhaTodos).join('') :
        vazio('Nenhum erro nesta seleção.', '');
    }
  }

  function vazio(titulo, texto) {
    return '<div class="ce-vazio"><strong>' + titulo + '</strong>' + (texto ? '<p>' + texto + '</p>' : '') + '</div>';
  }

  function renderDiagnostico() {
    var el = $('ceDiagnostico');
    if (!el) return;
    var ativos = estado.erros.filter(function (e) { return e.status === 'ativo'; });
    if (ativos.length < 3) { el.style.display = 'none'; return; }
    var porMateria = {}, porMotivo = {};
    ativos.forEach(function (e) {
      porMateria[e.materia] = (porMateria[e.materia] || 0) + 1;
      porMotivo[e.motivo] = (porMotivo[e.motivo] || 0) + 1;
    });
    var topMat = Object.keys(porMateria).sort(function (a, b) { return porMateria[b] - porMateria[a]; })[0];
    var topMot = Object.keys(porMotivo).sort(function (a, b) { return porMotivo[b] - porMotivo[a]; })[0];
    var pct = Math.round(porMotivo[topMot] / ativos.length * 100);
    var dica = {
      nao_sabia: 'volte à teoria antes de fazer mais questões desse tema.',
      confundiu: 'monte um quadro comparativo dos conceitos que você mistura.',
      falta_atencao: 'grife o comando da questão (correta/incorreta, exceto) antes de ler as alternativas.',
      faltou_tempo: 'treine com cronômetro e pule questões longas na primeira passada.',
      chutou: 'marque as questões em que teve dúvida e revise mesmo quando acertar.'
    }[topMot] || '';
    el.innerHTML = '<span>📍 Onde você mais erra: <strong>' + esc(topMat) + '</strong> (' + porMateria[topMat] + ')</span>'
      + '<span>🧠 Motivo mais comum: <strong>' + MOTIVOS[topMot].curto + '</strong> (' + pct + '%) — ' + dica + '</span>';
    el.style.display = '';
  }

  function etapaDots(e) {
    var n = e.status === 'dominado' ? INTERVALOS.length : e.etapa;
    var s = '';
    for (var i = 0; i < INTERVALOS.length; i++) s += '<i class="' + (i < n ? 'on' : '') + '"></i>';
    return '<span class="ce-dots" title="Etapa ' + Math.min(n, INTERVALOS.length) + ' de ' + INTERVALOS.length + '">' + s + '</span>';
  }

  function meta(e) {
    var partes = [esc(ORIGENS[e.origem] || e.origem)];
    if (e.origem_ref) partes.push(esc(e.origem_ref));
    if (e.banca) partes.push(esc(e.banca));
    return partes.join(' · ');
  }

  function cardRevisao(e) {
    var atrasada = e.proxima_revisao < hojeStr();
    var revelado = !!estado.revelados[e.id];
    var html = '<div class="ce-item" data-id="' + e.id + '">'
      + '<div class="ce-item-head">'
      +   '<span class="ce-tag motivo-' + e.motivo + '">' + MOTIVOS[e.motivo].curto + '</span>'
      +   '<strong>' + esc(e.materia) + '</strong>' + (e.topico ? ' · ' + esc(e.topico) : '')
      +   etapaDots(e)
      + '</div>'
      + '<div class="ce-meta">' + meta(e)
      +   (atrasada ? ' · <span class="ce-atrasada">atrasada desde ' + dataBR(e.proxima_revisao) + '</span>' : '')
      +   (e.reincidencias ? ' · errou de novo ' + e.reincidencias + 'x' : '')
      + '</div>';
    if (e.enunciado) html += '<div class="ce-enunciado">' + esc(e.enunciado) + '</div>';
    if (!revelado) {
      html += '<div class="ce-prompt">Antes de abrir: qual é a resposta certa e por quê?</div>'
        + '<div class="ce-actions"><button class="btn btn-sm btn-outline" onclick="CadernoErros.revelar(\'' + e.id + '\')">Mostrar resposta e lição</button></div>';
    } else {
      html += '<div class="ce-resposta">'
        + (e.resposta_marcada ? '<div><span class="ce-lbl">Você marcou</span><s>' + esc(e.resposta_marcada) + '</s></div>' : '')
        + (e.resposta_correta ? '<div><span class="ce-lbl">Correta</span>' + esc(e.resposta_correta) + '</div>' : '')
        + (e.licao ? '<div class="ce-licao"><span class="ce-lbl">Lição</span>' + esc(e.licao) + '</div>' : '')
        + '</div>'
        + '<div class="ce-actions">'
        +   '<button class="btn btn-sm ce-btn-ok" onclick="CadernoErros.revisar(\'' + e.id + '\', true)">✓ Acertei</button>'
        +   '<button class="btn btn-sm ce-btn-erro" onclick="CadernoErros.revisar(\'' + e.id + '\', false)">✗ Errei de novo</button>'
        + '</div>';
    }
    return html + '</div>';
  }

  function linhaTodos(e) {
    var situacao = e.status === 'dominado'
      ? '<span class="ce-dominado">✓ Dominado</span>'
      : 'Revisar em ' + dataBR(e.proxima_revisao);
    return '<div class="ce-row">'
      + '<div class="ce-row-info">'
      +   '<div><span class="ce-tag motivo-' + e.motivo + '">' + MOTIVOS[e.motivo].curto + '</span>'
      +   '<strong>' + esc(e.materia) + '</strong>' + (e.topico ? ' · ' + esc(e.topico) : '') + '</div>'
      +   '<span>' + meta(e) + ' · registrado em ' + new Date(e.created_at).toLocaleDateString('pt-BR') + ' · ' + situacao + '</span>'
      +   (e.licao ? '<span class="ce-row-licao">💡 ' + esc(e.licao) + '</span>' : '')
      + '</div>'
      + etapaDots(e)
      + '<div class="ce-row-actions">'
      +   '<button onclick="CadernoErros.editar(\'' + e.id + '\')" title="Editar">✎</button>'
      +   '<button onclick="CadernoErros.arquivar(\'' + e.id + '\')" title="Arquivar (sai do caderno)">🗄</button>'
      + '</div>'
      + '</div>';
  }

  function preencherFiltro() {
    var sel = $('ceFiltroMateria');
    var mats = [];
    estado.erros.forEach(function (e) { if (mats.indexOf(e.materia) === -1) mats.push(e.materia); });
    mats.sort();
    sel.innerHTML = '<option value="">Todas as matérias (' + estado.erros.length + ')</option>'
      + mats.map(function (m) {
          var n = estado.erros.filter(function (e) { return e.materia === m; }).length;
          return '<option value="' + esc(m) + '"' + (m === estado.filtroMateria ? ' selected' : '') + '>' + esc(m) + ' (' + n + ')</option>';
        }).join('');
  }

  // ---------- acoes ----------
  function trocarAba(aba) { estado.aba = aba; render(); }
  function filtrar(m) { estado.filtroMateria = m; render(); }
  function revelar(id) { estado.revelados[id] = true; render(); }

  async function revisar(id, acertou) {
    var e = estado.erros.find(function (x) { return x.id === id; });
    if (!e) return;
    var upd = { revisoes: (e.revisoes || 0) + 1, ultima_revisao: new Date().toISOString() };
    if (acertou) {
      var etapa = (e.etapa || 0) + 1;
      upd.etapa = etapa;
      if (etapa >= INTERVALOS.length) {
        upd.status = 'dominado';
        upd.proxima_revisao = hojeStr();
      } else {
        upd.proxima_revisao = somarDias(INTERVALOS[etapa]);
      }
    } else {
      upd.etapa = 0;
      upd.reincidencias = (e.reincidencias || 0) + 1;
      upd.proxima_revisao = somarDias(INTERVALOS[0]);
    }
    var r = await sb().from('caderno_erros').update(upd).eq('id', id);
    if (r.error) { alert('Não foi possível salvar a revisão: ' + r.error.message); return; }
    Object.assign(e, upd);
    delete estado.revelados[id];
    if (acertou) pontos(PONTOS_ACERTO);
    if (upd.status === 'dominado' && typeof window.confetti === 'function') {
      try { window.confetti({ particleCount: 60, spread: 60, origin: { y: 0.7 } }); } catch (x) {}
    }
    render();
  }

  async function arquivar(id) {
    if (!confirm('Arquivar este erro? Ele sai do caderno e das revisões.')) return;
    var r = await sb().from('caderno_erros').update({ status: 'arquivado' }).eq('id', id);
    if (r.error) { alert('Não foi possível arquivar: ' + r.error.message); return; }
    estado.erros = estado.erros.filter(function (e) { return e.id !== id; });
    render();
  }

  // ---------- modal ----------
  async function abrirModal(id) {
    estado.editandoId = id || null;
    var e = id ? estado.erros.find(function (x) { return x.id === id; }) : null;
    $('ceModalTitulo').textContent = e ? 'Editar erro' : 'Registrar erro';
    var mats = await materiasDoPlano();
    $('ceMateriasList').innerHTML = mats.map(function (m) { return '<option value="' + esc(m) + '">'; }).join('');
    $('ceMateria').value = e ? e.materia : (estado.filtroMateria || '');
    $('ceTopico').value = e ? (e.topico || '') : '';
    $('ceOrigem').value = e ? e.origem : 'questoes';
    $('ceOrigemRef').value = e ? (e.origem_ref || '') : '';
    $('ceBanca').value = e ? (e.banca || '') : '';
    $('ceEnunciado').value = e ? (e.enunciado || '') : '';
    $('ceMarcada').value = e ? (e.resposta_marcada || '') : '';
    $('ceCorreta').value = e ? (e.resposta_correta || '') : '';
    $('ceLicao').value = e ? (e.licao || '') : '';
    var motivo = e ? e.motivo : 'nao_sabia';
    document.querySelectorAll('#ceMotivos input').forEach(function (r) { r.checked = r.value === motivo; });
    $('ceModalErro').textContent = '';
    $('ceModalOverlay').classList.add('show');
    setTimeout(function () { $('ceMateria').focus(); }, 50);
  }

  function fecharModal() { $('ceModalOverlay').classList.remove('show'); estado.editandoId = null; }

  async function salvar() {
    var materia = $('ceMateria').value.trim();
    var licao = $('ceLicao').value.trim();
    var msg = $('ceModalErro');
    if (!materia) { msg.textContent = 'Informe a matéria.'; $('ceMateria').focus(); return; }
    if (!licao) { msg.textContent = 'Escreva a lição: a regra que evita esse erro da próxima vez.'; $('ceLicao').focus(); return; }
    var motivoEl = document.querySelector('#ceMotivos input:checked');
    var dados = {
      materia: materia,
      topico: $('ceTopico').value.trim() || null,
      origem: $('ceOrigem').value,
      origem_ref: $('ceOrigemRef').value.trim() || null,
      banca: $('ceBanca').value.trim() || null,
      enunciado: $('ceEnunciado').value.trim() || null,
      resposta_marcada: $('ceMarcada').value.trim() || null,
      resposta_correta: $('ceCorreta').value.trim() || null,
      motivo: motivoEl ? motivoEl.value : 'nao_sabia',
      licao: licao
    };
    var btn = $('ceBtnSalvar');
    btn.disabled = true;
    var r;
    if (estado.editandoId) {
      r = await sb().from('caderno_erros').update(dados).eq('id', estado.editandoId);
    } else {
      dados.user_id = uid();
      dados.proxima_revisao = somarDias(INTERVALOS[0]);
      r = await sb().from('caderno_erros').insert([dados]);
    }
    btn.disabled = false;
    if (r.error) { msg.textContent = 'Erro ao salvar: ' + r.error.message; return; }
    var novo = !estado.editandoId;
    fecharModal();
    if (novo) pontos(PONTOS_REGISTRO);
    await carregar();
  }

  window.CadernoErros = {
    carregar: carregar,
    trocarAba: trocarAba,
    filtrar: filtrar,
    revelar: revelar,
    revisar: revisar,
    arquivar: arquivar,
    editar: abrirModal,
    novo: function () { abrirModal(null); },
    fecharModal: fecharModal,
    salvar: salvar,
    _intervalos: INTERVALOS
  };
})();
