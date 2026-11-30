const cardThemes = {
  nubank: 'Nubank (roxo)',
  inter: 'Inter (laranja)',
  itau: 'Itaú (azul-marinho e laranja)',
  mercadopago: 'Mercado Pago (azul e ciano)',
  santander: 'Santander / Bradesco (vermelho)',
  caixa: 'Caixa (azul royal)',
  picpay: 'PicPay / Sicredi (verde-esmeralda)',
  c6: 'C6 / Black Carbon (grafite escuro)'
};
const legacyCardThemes = {purple:'nubank',navy:'itau',green:'picpay',red:'santander',rose:'santander'};
const resolveCardTheme = theme => {
  if(Object.hasOwn(cardThemes,theme)) return theme;
  return Object.hasOwn(legacyCardThemes,theme) ? legacyCardThemes[theme] : 'nubank';
};
const cardBrands = ['Mastercard','Visa','Elo','American Express','Hipercard','Outra'];
const cardIconPaths = {
  credit_card:'M3 5h18v14H3zM3 10h18m-15 5h4',
  add_card:'M3 5h18v7M3 10h18M3 5v14h10m5-5v8m-4-4h8',
  receipt_long:'M5 3l2 2 2-2 2 2 2-2 2 2 2-2v16l-2 2-2-2-2 2-2-2-2 2-2-2zm3 6h6m-6 4h6m-6 4h4',
  verified_user:'M12 2l8 4v5c0 5-3 8-8 11-5-3-8-6-8-11V6zm-3 10 2 2 4-5',
  add:'M12 5v14M5 12h14',
  check:'m5 12 4 4L19 6',
  check_circle:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0zm-15 0 3 3 6-6',
  calendar_today:'M4 5h16v16H4zm0 5h16M8 3v4m8-4v4',
  tune:'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M11 4v4m5 2v4m-8 2v4',
  edit:'m4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4',
  lock:'M5 11h14v10H5zm3 0V7a4 4 0 0 1 8 0v4m-4 4v2',
  lock_open:'M5 11h14v10H5zm3 0V7a4 4 0 0 1 8 0m-4 8v2',
  delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7'
};
const cardIcon = name => '<span class="cards-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="'+cardIconPaths[name]+'"/></svg></span>';
const cardMoney = value => currency.format(Number(value) || 0);
const cardPercent = value => Number(value || 0).toLocaleString('pt-BR',{maximumFractionDigits:1})+'%';
const cardDefault = {name:'',brand:'Mastercard',last4Digits:'',creditLimit:'0.00',limitAlertPercent:80,closingDay:3,dueDay:10,cardTheme:'nubank',isLocked:false,active:true};
let demoCards = [
  {...cardDefault,id:1,name:'FinFlow Black',last4Digits:'4829',cardTheme:'c6',creditLimit:'8000.00',currentInvoice:'2150.00',invoiceStatus:'open'},
  {...cardDefault,id:2,name:'Inter Gold',brand:'Visa',last4Digits:'9104',creditLimit:'5000.00',currentInvoice:'1270.50',invoiceStatus:'open',closingDay:18,dueDay:25,cardTheme:'inter'}
];

async function loadCards(){
  if(appMode !== 'demo') return apiRequest('/api/cards');
  const totals = {totalLimit:0,currentInvoice:0,availableLimit:0,activeCount:0};
  const items = demoCards.map(card=>{
    const limit = Number(card.creditLimit), invoice = Number(card.currentInvoice);
    const available = Math.max(0,limit-invoice);
    if(card.active){
      totals.totalLimit += limit;
      totals.currentInvoice += invoice;
      totals.availableLimit += available;
      totals.activeCount++;
    }
    return {...card,availableLimit:available,utilizedPercent:limit ? invoice/limit*100 : 0};
  });
  return {items,summary:{...totals,utilizedPercent:totals.totalLimit ? totals.currentInvoice/totals.totalLimit*100 : 0}};
}

async function changeCard(id, method, body){
  if(appMode !== 'demo'){
    const request = {
      method,cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(12000)
    };
    if(body !== undefined){
      request.headers = {'Content-Type':'application/json'};
      request.body = JSON.stringify(body);
    }
    const response = await fetch('/api/cards'+(id == null ? '' : '/'+id),request);
    if(response.ok) return;
    const details = response.status === 400 ? await response.json().catch(()=>null) : null;
    throw Object.assign(new Error('API request failed'),{
      status:response.status,
      backendMessage:details?.message || details?.error
    });
  }
  if(method === 'DELETE') demoCards = demoCards.filter(card=>card.id !== id);
  else if(id) demoCards = demoCards.map(card=>card.id === id ? {...card,...body} : card);
  else demoCards.push({...cardDefault,...body,id:Math.max(0,...demoCards.map(card=>card.id))+1,currentInvoice:'0.00',invoiceStatus:'open'});
}

function mountCards(focus){
  const epoch = accountEpoch;
  let filter = 'all', items = [], editing = null, busy = false;
  main.innerHTML = `
    <section class="cards-view-content">
      <div class="cards-heading"><div><h1 tabindex="-1">Meus Cartões</h1>
        <p>Gerencie seus cartões de crédito, acompanhe faturas e controle seus limites.</p></div>
        <button type="button" class="cards-primary" data-card-action="add">${cardIcon('add_card')} Cadastrar novo cartão</button>
      </div>
      <div class="cards-kpis"></div>
      ${appMode === 'demo' ? '<p class="cards-demo">Dados fictícios para demonstração</p>' : ''}
      <p class="cards-notice" role="status"></p>
      <button type="button" data-card-action="retry" hidden>Tentar novamente</button>
      <div class="cards-layout">
        <section class="cards-collection" aria-labelledby="cards-title">
          <div class="cards-list-heading"><h2 id="cards-title">Cartões cadastrados</h2><span class="cards-count"></span></div>
          <div class="cards-filters" role="group" aria-label="Filtrar cartões">
            ${[['all','Todos'],['open','Fatura aberta'],['closed','Fechada']].map(([value,label])=>
              `<button type="button" data-filter="${value}" aria-pressed="${value === filter}">${label}</button>`).join('')}
          </div>
          <div class="cards-list"></div>
        </section>
        <form class="cards-editor" aria-labelledby="cards-editor-title">
          <h2 id="cards-editor-title" tabindex="-1">${cardIcon('credit_card')} <span>Cadastrar cartão</span></h2>
          <fieldset>
            <label>Nome / apelido do cartão<input name="name" required maxlength="60" placeholder="Ex. Cartão principal"></label>
            <div class="cards-form-pair">
              <label>Bandeira<select name="brand">${cardBrands.map(brand=>`<option>${brand}</option>`).join('')}</select></label>
              <label>Últimos 4 dígitos<input name="last4Digits" required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="0000"></label>
            </div>
            <label>Limite total do cartão<input name="creditLimit" required inputmode="numeric" maxlength="20" placeholder="R$ 0,00"></label>
            <label class="cards-alert">Alerta de limite utilizado <output></output>
              <input name="limitAlertPercent" type="range" min="0" max="100">
            </label>
            <div class="cards-form-pair">
              ${[['closingDay','Dia de fechamento'],['dueDay','Dia de vencimento']].map(([key,label])=>
                `<label>${label}<select name="${key}">${Array.from({length:31},(_,i)=>`<option value="${i+1}">Dia ${String(i+1).padStart(2,'0')}</option>`).join('')}</select></label>`).join('')}
            </div>
            <fieldset class="cards-swatches"><legend>Estilo visual do cartão</legend>
              ${Object.entries(cardThemes).map(([value,label])=>`<label data-card-theme="${value}" title="${label}">
                <input type="radio" name="cardTheme" value="${value}" aria-label="${label}" required>
                ${cardIcon('check')}</label>`).join('')}
            </fieldset>
            <div class="cards-preview" role="group" aria-label="Prévia do cartão"></div>
            <button type="submit" class="cards-primary">${cardIcon('check_circle')} Salvar cartão e limite</button>
            <button type="button" data-card-action="reset">Cancelar ou redefinir campos</button>
          </fieldset>
          <p class="cards-error" role="alert"></p>
        </form>
      </div>
      <dialog class="cards-delete"><form method="dialog">
        <h2>Excluir cartão?</h2><p>Os lançamentos serão mantidos e perderão o vínculo com este cartão.</p>
        <div><button value="cancel" autofocus>Cancelar</button><button value="delete">Excluir cartão</button></div>
      </form></dialog>
    </section>`;
  const root = main.firstElementChild;
  const find = selector => root.querySelector(selector);
  const current = () => root.isConnected && accountEpoch === epoch;
  const editor = find('.cards-editor');
  const fields = editor.elements;
  const editorTitle = find('#cards-editor-title');
  const notice = find('.cards-notice');
  const retry = find('[data-card-action="retry"]');
  const error = find('.cards-error');
  const limitCents = () => Number(fields.creditLimit.value.replace(/\D/g,''));
  const updateAlert = () => {
    const percent = Number(fields.limitAlertPercent.value);
    find('.cards-alert output').value = percent+'% ('+format(Math.round(limitCents()*percent/100))+')';
  };
  const preview = find('.cards-preview');
  function updatePreview(){
    preview.innerHTML = cardVisual({
      name: fields.name.value.trim() || 'Nome do cartão',
      last4Digits: fields.last4Digits.value || '0000',
      brand: fields.brand.value,
      cardTheme: fields.cardTheme.value
    },accountName());
  }
  function edit(card = null, target){
    editing = card;
    editorTitle.querySelector('span:last-child').textContent = card ? 'Editar cartão' : 'Cadastrar cartão';
    const values = card ?? cardDefault;
    for(const key of ['name','last4Digits','limitAlertPercent','closingDay','dueDay']) fields[key].value = values[key];
    fields.cardTheme.value = resolveCardTheme(values.cardTheme);
    const customBrand = fields.brand.querySelector('[data-custom-brand]');
    customBrand?.remove();
    if(!cardBrands.includes(values.brand)){
      const option = new Option(values.brand,values.brand);
      option.dataset.customBrand = '';
      fields.brand.add(option);
    }
    fields.brand.value = values.brand;
    fields.creditLimit.value = card ? cardMoney(values.creditLimit) : '';
    fields.creditLimit.setCustomValidity('');
    error.textContent = '';
    updateAlert();
    updatePreview();
    if(target) fields[target].focus();
  }
  function renderList(){
    const visible = items.filter(card=>filter === 'all' || card.invoiceStatus === filter);
    const list = find('.cards-list');
    list.innerHTML = visible.map(card=>cardTile(card,accountName())).join('')
      + (visible.length ? '' : '<p class="cards-empty">Nenhum cartão neste filtro.</p>')
      + '<button type="button" class="cards-add-tile" data-card-action="add">'+cardIcon('add')+'<strong>Cadastrar novo cartão</strong><span>Adicione cartões físicos ou virtuais para acompanhar limites e faturas.</span></button>';
  }
  function renderSummary(summary){
    const metrics = [
      ['Limite total consolidado',summary.totalLimit,'credit_card','Soma dos cartões ativos','limit'],
      ['Fatura atual (total)',summary.currentInvoice,'receipt_long',cardPercent(summary.utilizedPercent)+' utilizado no ciclo vigente','invoice'],
      ['Limite disponível',summary.availableLimit,'verified_user','Livre para novas compras','available']
    ];
    find('.cards-kpis').innerHTML = metrics.map(([label,value,icon,detail,tone])=>`
      <article class="cards-kpi" data-tone="${tone}"><div><h2>${label}</h2>${cardIcon(icon)}</div>
        <strong>${cardMoney(value)}</strong><small>${detail}</small></article>`).join('');
    find('.cards-count').textContent = summary.activeCount+' '+(summary.activeCount === 1 ? 'ativo' : 'ativos');
  }
  async function refresh(){
    retry.hidden = true;
    notice.textContent = 'Carregando cartões…';
    try{
      const data = await loadCards();
      if(!current()) return;
      items = data.items;
      renderSummary(data.summary);
      renderList();
      notice.textContent = '';
    }catch(failure){
      if(!current()) return;
      notice.textContent = cardsFailure(failure,'carregar os cartões');
      retry.hidden = false;
    }
  }
  async function mutate(id, method, data, action, success){
    if(busy) return;
    busy = true;
    root.setAttribute('aria-busy','true');
    editor.querySelector('fieldset').disabled = true;
    error.textContent = '';
    try{
      await changeCard(id,method,data);
      if(!current()) return;
      success?.();
      await refresh();
      if(current() && !retry.hidden) notice.textContent = 'Alteração salva. '+notice.textContent;
      else if(current()) notice.textContent = 'Alteração salva.';
      if(current() && id) (find(`[data-id="${id}"] [data-card-action]`) ?? editorTitle).focus();
    }catch(failure){
      if(current()) (action === 'salvar o cartão' ? error : notice).textContent = cardsFailure(failure,action);
    }finally{
      busy = false;
      if(current()){
        root.removeAttribute('aria-busy');
        editor.querySelector('fieldset').disabled = false;
      }
    }
  }

  fields.creditLimit.addEventListener('input',()=>{
    fields.creditLimit.setCustomValidity('');
    fields.creditLimit.value = format(limitCents());
    updateAlert();
  });
  fields.limitAlertPercent.addEventListener('input',updateAlert);
  editor.addEventListener('input',event=>{
    if(['name','last4Digits','brand','cardTheme'].includes(event.target.name)) updatePreview();
  });
  editor.addEventListener('submit',event=>{
    event.preventDefault();
    const cents = limitCents();
    if(!Number.isSafeInteger(cents) || cents <= 0 || cents > 999999999999){
      fields.creditLimit.setCustomValidity('Informe um limite entre R$ 0,01 e R$ 9.999.999.999,99.');
      fields.creditLimit.reportValidity();
      return;
    }
    const input = new FormData(editor);
    const name = input.get('name').trim();
    if(!name){
      error.textContent = 'Informe o nome do cartão.';
      fields.name.focus();
      return;
    }
    const selectedTheme = input.get('cardTheme');
    const payload = {
      name,brand:input.get('brand').trim(),last4Digits:input.get('last4Digits'),
      creditLimit:(cents/100).toFixed(2),
      limitAlertPercent:fields.limitAlertPercent.valueAsNumber,
      closingDay:Number(input.get('closingDay')),dueDay:Number(input.get('dueDay')),
      cardTheme:selectedTheme
    };
    if(editing && selectedTheme === resolveCardTheme(editing.cardTheme)){
      delete payload.cardTheme;
    }
    mutate(editing ? Number(editing.id) : null,editing ? 'PATCH' : 'POST',payload,'salvar o cartão',()=>edit());
  });
  root.addEventListener('click',event=>{
    const button = event.target.closest('button');
    if(!button || busy) return;
    if(button.dataset.filter){
      filter = button.dataset.filter;
      root.querySelectorAll('[data-filter]').forEach(control=>control.setAttribute('aria-pressed',String(control === button)));
      renderList();
      return;
    }
    const action = button.dataset.cardAction;
    if(action === 'retry') return void refresh();
    if(action === 'add') return edit(null,'name');
    if(action === 'reset') return edit(null,'name');
    const card = items.find(item=>Number(item.id) === Number(button.closest('[data-id]')?.dataset.id));
    if(!card) return;
    if(action === 'edit' || action === 'limit') return edit(card,action === 'edit' ? 'name' : 'creditLimit');
    if(action === 'lock') return void mutate(card.id,'PATCH',{isLocked:!card.isLocked},'alterar o bloqueio',()=>{
      if(editing?.id === card.id) editing = {...editing,isLocked:!card.isLocked};
    });
    if(action === 'delete'){
      const dialog = find('.cards-delete');
      dialog.returnValue = '';
      dialog.addEventListener('close',()=>{
        if(current() && dialog.returnValue === 'delete') mutate(card.id,'DELETE',undefined,'excluir o cartão',()=>{
          if(editing?.id === card.id) edit();
        });
      },{once:true});
      dialog.showModal();
    }
  });
  edit();
  refresh();
  if(focus) find('h1').focus();
}

function cardsFailure(error,action){
  if(error.status === 401) return 'Sua sessão expirou. Entre novamente para continuar.';
  if(error.status === 400 && typeof error.backendMessage === 'string' && error.backendMessage.trim()) return error.backendMessage;
  if(error.status === 400 || error.status === 422) return 'Confira os dados do cartão e tente novamente.';
  return 'Não foi possível '+action+'. Tente novamente.';
}

function cardVisual(card,holder){
  const theme = resolveCardTheme(card.cardTheme);
  const label = escape(card.name);
  return `<div class="cards-virtual" data-card-theme="${theme}">
    <div class="cards-virtual-top"><span class="cards-chip" aria-hidden="true"></span><h3>${label}</h3></div>
    <div class="cards-digits" aria-label="Final ${escape(card.last4Digits)}">•••• •••• •••• <strong>${escape(card.last4Digits)}</strong></div>
    <div class="cards-holder"><span><small>Titular</small>${escape(holder)}</span><strong>${escape(card.brand)}</strong></div>
  </div>`;
}

function cardTile(card,holder){
  const utilized = Math.max(0,Math.min(100,Number(card.utilizedPercent) || 0));
  const status = card.invoiceStatus === 'closed' ? 'Fatura fechada' : 'Fatura aberta';
  const lock = card.isLocked ? 'Desbloquear cartão' : 'Bloquear cartão';
  const action = (key,icon,title) => `<button type="button" data-card-action="${key}" aria-label="${title}" title="${title}">${cardIcon(icon)}</button>`;
  return `<article class="cards-tile" data-id="${Number(card.id)}">
    ${cardVisual(card,holder)}
    <div class="cards-tile-values"><strong>Fatura atual<br>${cardMoney(card.currentInvoice)}</strong><span>Limite<br>${cardMoney(card.creditLimit)}</span></div>
    <progress max="100" value="${utilized}" aria-label="Limite utilizado">${utilized}%</progress>
    <p>Restam <strong>${cardMoney(card.availableLimit)}</strong> disponíveis</p>
    <div class="cards-tile-meta"><span>${cardIcon('calendar_today')} Fecha dia ${Number(card.closingDay)} · vence dia ${Number(card.dueDay)}</span>
      <span class="cards-status">${card.isLocked ? 'Bloqueado' : card.active ? status : 'Inativo'}</span></div>
    <div class="cards-tile-actions">
      <button type="button" data-card-action="limit">${cardIcon('tune')} Ajustar limite</button>
      ${action('edit','edit','Editar cartão')}${action('lock',card.isLocked ? 'lock_open' : 'lock',lock)}${action('delete','delete','Excluir cartão')}
    </div>
  </article>`;
}
