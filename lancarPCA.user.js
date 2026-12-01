// ==UserScript==
// @name         Auto-Justificador SIGEDUCA (Consulta Automática + Múltiplos Alunos)
// @namespace    http://tampermonkey.net/
// @version      4.0
// @description  Consulta automática, agrupa dias, pula existentes, aceita múltiplos alunos e sobrevive aos reloads.
// @author       Lucas Monteiro
// @match        http://sigeduca.seduc.mt.gov.br/ged/hwmgedatestado.aspx*
// @icon         https://www.google.com/s2/favicons?sz=64&domain=gov.br
// @grant        none
// @updateURL    https://github.com/lksoumon/lancarPCA/raw/refs/heads/main/lancarPCA.user.js
// @downloadURL  https://github.com/lksoumon/lancarPCA/raw/refs/heads/main/lancarPCA.user.js
// ==/UserScript==

(function() {
    'use strict';

    if (window.location.href.toLowerCase().indexOf('hwmgedatestado.aspx') === -1) return;

    // ==========================================
    // 1. ESTADO DA AUTOMAÇÃO (Memória do Navegador)
    // ==========================================
    const ESTADO_ATUAL = sessionStorage.getItem('sglote_estado') || 'INATIVO'; // INATIVO, INICIANDO_ALUNO, BUSCANDO, PROCESSANDO

    // ==========================================
    // 2. CONSTRUÇÃO DO PAINEL LATERAL
    // ==========================================
    const stylePanel = document.createElement('style');
    stylePanel.innerHTML = `
        #panel-lote-sigeduca {
            position: fixed; top: 50px; right: -340px; width: 320px; height: 85vh;
            background-color: #f4f6f9; border: 2px solid #065195; border-radius: 8px 0 0 8px;
            box-shadow: -2px 0px 10px rgba(0,0,0,0.3); z-index: 999999; padding: 15px;
            font-family: Verdana, sans-serif; transition: right 0.3s ease; overflow-y: auto;
        }
        #panel-lote-sigeduca.aberto { right: 0; }
        #btn-toggle-panel {
            position: fixed; top: 50px; right: 0; background-color: #065195; color: white;
            border: none; padding: 10px 15px; cursor: pointer; z-index: 1000000;
            border-radius: 4px 0 0 4px; font-weight: bold;
        }
        .panel-input { width: 100%; margin-bottom: 10px; padding: 5px; border: 1px solid #ccc; border-radius: 4px; box-sizing: border-box; }
        .btn-acao { width: 100%; padding: 10px; background-color: #28a745; color: white; border: none; border-radius: 4px; cursor: pointer; font-weight: bold; margin-bottom: 5px;}
        .btn-acao:hover { background-color: #218838; }
        .btn-acao:disabled { background-color: #6c757d; cursor: not-allowed; }
        .btn-parar { background-color: #dc3545; }
        .btn-parar:hover { background-color: #c82333; }
        .btn-limpar { background-color: #6c757d; }
        .btn-limpar:hover { background-color: #5a6268; }
        #status-lote { margin-top: 10px; font-size: 11px; font-weight: bold; color: #065195; background: #e9ecef; padding: 8px; border-radius: 4px;}
        .container-botoes-json { display: flex; gap: 5px; margin-bottom: 5px; }
    `;
    document.head.appendChild(stylePanel);

    const btnToggle = document.createElement('button');
    btnToggle.id = 'btn-toggle-panel';
    btnToggle.innerText = '⚙️ Lançar PCA';
    document.body.appendChild(btnToggle);

    const painel = document.createElement('div');
    painel.id = 'panel-lote-sigeduca';
    painel.innerHTML = `
        <h3 style="color:#065195; font-size:14px; margin-top:0; margin-bottom:15px;">Automação de Justificativas</h3>
        <label style="font-size:11px;">Ano Base:</label>
        <input type="text" id="ipt-ano" class="panel-input" value="${sessionStorage.getItem('sglote_ano') || '2026'}">
        <label style="font-size:11px;">Texto da Justificativa:</label>
        <textarea id="ipt-obs" class="panel-input" style="height: 60px;">${sessionStorage.getItem('sglote_obs') || 'Compensação de Ausencia via Recomposição da Aprendizagem, conforme Portaria n 299/2025/GS/SEDUC/MT.'}</textarea>
        <label style="font-size:11px;">JSON de Faltas (1 ou múltiplos alunos):</label>
        <textarea id="ipt-json" class="panel-input" style="height: 120px; font-size:10px;" placeholder='Cole os dados aqui (pode ser 1 aluno ou vários separados por vírgula)'>${sessionStorage.getItem('sglote_json') || ''}</textarea>

        <div class="container-botoes-json">
            <button id="btn-iniciar" class="btn-acao">▶ Iniciar</button>
            <button id="btn-limpar" class="btn-acao btn-limpar">🗑️ Limpar Tudo</button>
        </div>
        <button id="btn-parar" class="btn-acao btn-parar" style="display:none;">⏹ Parar Execução</button>

        <div id="status-lote">Status: Aguardando...</div>
        <iframe id="iframe-worker" style="width:100%; height:200px; border:1px solid #ccc; margin-top:10px; background:#fff; display:none;"></iframe>
    `;
    document.body.appendChild(painel);

    const btnIniciar = document.getElementById('btn-iniciar');
    const btnLimpar = document.getElementById('btn-limpar');
    const btnParar = document.getElementById('btn-parar');
    const statusDiv = document.getElementById('status-lote');
    const iframe = document.getElementById('iframe-worker');

    btnToggle.addEventListener('click', () => painel.classList.toggle('aberto'));

    // ==========================================
    // 3. FUNÇÕES AUXILIARES DE DATAS E TABELA
    // ==========================================
    function strParaData(ddmmyyyy) {
        let [d, m, y] = ddmmyyyy.split('/');
        return new Date(y, parseInt(m) - 1, parseInt(d));
    }

    function formatarData(d) {
        return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
    }

    function obterAtestadosExistentes() {
        let intervalos = [];
        let tabela = document.getElementById("GriddetalhesContainerTbl");
        if (!tabela) return intervalos;

        let linhas = tabela.getElementsByTagName("tr");
        for (let i = 1; i < linhas.length; i++) {
            let num = ("0000" + i).slice(-4);
            let dtIniSpan = document.getElementById("span_vGEDATEPERINI_" + num);
            let dtFinSpan = document.getElementById("span_vGEDATEPERFIN_" + num);
            if (dtIniSpan && dtFinSpan) {
                intervalos.push({
                    ini: strParaData(dtIniSpan.innerText.trim() + "/" + (sessionStorage.getItem('sglote_ano') || '2026')),
                    fin: strParaData(dtFinSpan.innerText.trim() + "/" + (sessionStorage.getItem('sglote_ano') || '2026'))
                });
            }
        }
        return intervalos;
    }

    function dataJaJustificada(dataObj, existentes) {
        for (let ext of existentes) {
            if (dataObj >= ext.ini && dataObj <= ext.fin) return true;
        }
        return false;
    }

    function extrairEAgruparDatas(chavesFaltas, ano) {
        if (!chavesFaltas || chavesFaltas.length === 0) return [];
        let datas = chavesFaltas.map(d => {
            let [dia, mes] = d.split('/');
            return new Date(ano, parseInt(mes) - 1, parseInt(dia));
        });

        datas.sort((a, b) => a - b);
        let grupos = [];

        let grupoAtual = { ini: datas[0], fin: datas[0] };
        for (let i = 1; i < datas.length; i++) {
            let diffDias = Math.round((datas[i] - datas[i - 1]) / (1000 * 60 * 60 * 24));
            if (diffDias === 1) {
                grupoAtual.fin = datas[i];
            } else if (diffDias > 1) {
                grupos.push(grupoAtual);
                grupoAtual = { ini: datas[i], fin: datas[i] };
            }
        }
        grupos.push(grupoAtual);
        return grupos.map(g => ({ ini: formatarData(g.ini), fin: formatarData(g.fin) }));
    }

    function limparTudoState() {
        document.getElementById('ipt-json').value = '';
        sessionStorage.removeItem('sglote_json');
        sessionStorage.removeItem('sglote_alunos');
        sessionStorage.removeItem('sglote_aluno_idx');
        sessionStorage.removeItem('sglote_fila');
        sessionStorage.removeItem('sglote_indice');
        sessionStorage.setItem('sglote_estado', 'INATIVO');
    }

    function proximoAluno() {
        let alunos = JSON.parse(sessionStorage.getItem('sglote_alunos') || '[]');
        let alunoIdx = parseInt(sessionStorage.getItem('sglote_aluno_idx') || '0') + 1;

        if (alunoIdx >= alunos.length) {
            statusDiv.innerHTML = `✅ Operação Concluída!<br>${alunos.length} alunos processados com sucesso.`;
            statusDiv.style.color = "green";
            limparTudoState();
            btnParar.style.display = 'none';
            btnIniciar.style.display = 'block';
            btnLimpar.style.display = 'block';
        } else {
            sessionStorage.setItem('sglote_aluno_idx', alunoIdx.toString());
            sessionStorage.setItem('sglote_estado', 'INICIANDO_ALUNO');
            window.location.reload();
        }
    }

    // ==========================================
    // 4. LÓGICA DE CONTROLE (BOTÕES)
    // ==========================================
    btnLimpar.addEventListener('click', () => {
        limparTudoState();
        statusDiv.innerHTML = "Memória apagada.";
        statusDiv.style.color = "#065195";
    });

    btnParar.addEventListener('click', () => {
        sessionStorage.setItem('sglote_estado', 'INATIVO');
        statusDiv.innerHTML = "❌ Execução cancelada pelo usuário.";
        statusDiv.style.color = "red";
        setTimeout(() => window.location.reload(), 1500);
    });

    btnIniciar.addEventListener('click', () => {
        let jsonText = document.getElementById('ipt-json').value.trim();
        const ano = document.getElementById('ipt-ano').value;
        const obs = document.getElementById('ipt-obs').value;

        // Auto-formata JSON (Se usuário colar {},{} transforma em [{},{}])
        if (!jsonText.startsWith('[')) {
            jsonText = '[' + jsonText + ']';
        }
        jsonText = jsonText.replace(/,\s*\]$/, ']'); // Remove vírgula sobrando no final

        try {
            const dados = JSON.parse(jsonText);
            if (!Array.isArray(dados) || dados.length === 0) throw new Error("JSON inválido ou vazio.");

            sessionStorage.setItem('sglote_json', document.getElementById('ipt-json').value); // Salva o texto original
            sessionStorage.setItem('sglote_ano', ano);
            sessionStorage.setItem('sglote_obs', obs);
            sessionStorage.setItem('sglote_alunos', JSON.stringify(dados));
            sessionStorage.setItem('sglote_aluno_idx', '0');
            sessionStorage.setItem('sglote_estado', 'INICIANDO_ALUNO');

            window.location.reload();
        } catch (error) {
            alert("Erro ao ler JSON. Verifique a formatação.");
            console.error(error);
        }
    });

    // ==========================================
    // 5. TRANSIÇÃO: BUSCANDO -> PROCESSANDO
    // ==========================================
    function avancarParaProcessamento() {
        try {
            const alunos = JSON.parse(sessionStorage.getItem('sglote_alunos'));
            const alunoIdx = parseInt(sessionStorage.getItem('sglote_aluno_idx'));
            const alunoAtual = alunos[alunoIdx];
            const ano = sessionStorage.getItem('sglote_ano');

            let existentes = obterAtestadosExistentes();
            let chavesFaltas = alunoAtual.faltas ? Object.keys(alunoAtual.faltas) : [];
            let gruposRaw = extrairEAgruparDatas(chavesFaltas, ano);

            let filaFinal = [];
            for (let g of gruposRaw) {
                let dataAux = strParaData(g.ini);
                let dataFim = strParaData(g.fin);
                let temSobreposicao = false;

                while (dataAux <= dataFim) {
                    if (dataJaJustificada(dataAux, existentes)) { temSobreposicao = true; break; }
                    dataAux.setDate(dataAux.getDate() + 1);
                }
                if (!temSobreposicao) filaFinal.push(g);
            }

            if (filaFinal.length === 0) {
                // Aluno não tem datas novas pra processar, pula pro próximo
                proximoAluno();
                return;
            }

            // Define a fila deste aluno e muda para PROCESSANDO
            sessionStorage.setItem('sglote_fila', JSON.stringify(filaFinal));
            sessionStorage.setItem('sglote_indice', '0');
            sessionStorage.setItem('sglote_estado', 'PROCESSANDO');

            window.location.reload();

        } catch (e) {
            console.error("Falha ao organizar fila:", e);
            sessionStorage.setItem('sglote_estado', 'INATIVO');
        }
    }

    // ==========================================
    // 6. MÁQUINA DE ESTADOS (Rodando no onload)
    // ==========================================
    if (ESTADO_ATUAL === 'INICIANDO_ALUNO') {
        painel.classList.add('aberto');
        btnIniciar.style.display = 'none';
        btnLimpar.style.display = 'none';
        btnParar.style.display = 'block';

        const alunos = JSON.parse(sessionStorage.getItem('sglote_alunos'));
        const alunoIdx = parseInt(sessionStorage.getItem('sglote_aluno_idx'));
        const alunoAtual = alunos[alunoIdx];

        sessionStorage.setItem('sglote_estado', 'BUSCANDO');
        statusDiv.innerHTML = `🔍 Consultando aluno (${alunoIdx + 1}/${alunos.length}): <br>${alunoAtual.nome}`;

        let inputAlunoTela = document.getElementById("vGEDALUCOD");
        let btnConsultar = document.getElementsByName("BCONSULTAR")[0];

        if (inputAlunoTela && btnConsultar) {
            inputAlunoTela.value = alunoAtual.codigo;
            inputAlunoTela.focus(); inputAlunoTela.blur();
            inputAlunoTela.dispatchEvent(new Event('change', { bubbles: true }));

            btnConsultar.click();
            setTimeout(() => {
                if (sessionStorage.getItem('sglote_estado') === 'BUSCANDO') {
                    avancarParaProcessamento();
                }
            }, 4000);
        }
    }
    else if (ESTADO_ATUAL === 'BUSCANDO') {
        painel.classList.add('aberto');
        btnIniciar.style.display = 'none';
        btnLimpar.style.display = 'none';
        btnParar.style.display = 'block';
        statusDiv.innerHTML = "⏳ Lendo atestados existentes na tela...";

        setTimeout(avancarParaProcessamento, 1500);
    }
    else if (ESTADO_ATUAL === 'PROCESSANDO') {
        painel.classList.add('aberto');
        btnIniciar.style.display = 'none';
        btnLimpar.style.display = 'none';
        btnParar.style.display = 'block';
        iframe.style.display = 'block';

        const FILA = JSON.parse(sessionStorage.getItem('sglote_fila') || '[]');
        const INDICE = parseInt(sessionStorage.getItem('sglote_indice') || '0');
        const ALUNOS = JSON.parse(sessionStorage.getItem('sglote_alunos') || '[]');
        const ALUNO_IDX = parseInt(sessionStorage.getItem('sglote_aluno_idx') || '0');
        const OBS = sessionStorage.getItem('sglote_obs');
        const alunoAtual = ALUNOS[ALUNO_IDX];

        if (INDICE >= FILA.length) {
            // Este aluno terminou, ir para o próximo
            proximoAluno();
        } else {
            let tarefaAtual = FILA[INDICE];
            let msgBloco = tarefaAtual.ini === tarefaAtual.fin ? tarefaAtual.ini : `${tarefaAtual.ini} a ${tarefaAtual.fin}`;
            statusDiv.innerHTML = `<b>Aluno ${ALUNO_IDX + 1} de ${ALUNOS.length}</b> <br> ${alunoAtual.nome.substring(0, 25)}... <br><br> Processando Bloco ${INDICE + 1}/${FILA.length}: <b>${msgBloco}</b>`;

            iframe.addEventListener('load', () => {
                setTimeout(() => {
                    try {
                        const doc = iframe.contentWindow.document;
                        if (doc.getElementById("GEDALUCOD")) {
                            doc.getElementById("GEDATETIPO").value = "3";
                            doc.getElementById("GEDATETIPO").dispatchEvent(new Event('change', { bubbles: true }));

                            let iptCodigo = doc.getElementById("GEDALUCOD");
                            iptCodigo.value = alunoAtual.codigo;
                            iptCodigo.focus(); iptCodigo.blur();
                            iptCodigo.dispatchEvent(new Event('change', { bubbles: true }));

                            let dtIni = doc.getElementById("GEDATEPERINI");
                            let dtFim = doc.getElementById("GEDATEPERFIN");
                            dtIni.value = tarefaAtual.ini;
                            dtFim.value = tarefaAtual.fin;
                            dtIni.dispatchEvent(new Event('change', { bubbles: true }));
                            dtFim.dispatchEvent(new Event('change', { bubbles: true }));

                            let observacao = doc.getElementById("GEDATEOBS");
                            observacao.value = OBS;
                            observacao.dispatchEvent(new Event('change', { bubbles: true }));

                            setTimeout(() => {
                                let btnConfirmar = doc.getElementsByName("BCONFIRMAR")[0];
                                if (btnConfirmar) {
                                    sessionStorage.setItem('sglote_indice', INDICE + 1);
                                    btnConfirmar.click();
                                    setTimeout(() => window.location.reload(), 5000);
                                }
                            }, 1500);
                        }
                    } catch (e) { console.error("Erro no iframe:", e); }
                }, 1000);
            });

            iframe.src = "http://sigeduca.seduc.mt.gov.br/ged/ttgedatestado.aspx?0,HWMGedAtestado,INS";
        }
    }

})();
