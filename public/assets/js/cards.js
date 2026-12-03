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
  shopping_cart:'M2 3h3l3 12h11l3-8H6m3 13h.01m9 0h.01',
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

let nextDemoCardId = Math.max(...demoCards.map(card=>card.id)) + 1;
const canChargeCard = card => card.active && !card.isLocked;

function cardMonthDay(date, offset, day){
  const target = new Date(date.slice(0,7)+'-01T00:00:00Z');
  target.setUTCMonth(target.getUTCMonth()+offset+1,0);
  target.setUTCDate(Math.min(day,target.getUTCDate()));
  return target.toISOString().split('T')[0];
}

function demoCardCycle(today, card){
  const day = (offset, value) => cardMonthDay(today,offset,value);
  const lastClosed = Number(today.slice(-2)) >= card.closingDay ? 0 : -1;
  const dueOffset = Number(card.dueDay < card.closingDay);
  const dueMonth = lastClosed + dueOffset;
  const closed = today <= day(dueMonth,card.dueDay);
  const endMonth = lastClosed + Number(!closed);
  return {start:day(endMonth - 1,card.closingDay),end:day(endMonth,card.closingDay),
    invoiceMonth:day(endMonth+dueOffset,card.dueDay).slice(0,7),closed};
}

const demoCardCents = amount => BigInt(String(amount).replace('.',''));
const demoSubscriptionMonths = 24;
const cardInstallmentAmount = (total,count,index) => Math.floor(total/count) + (index === 0 ? total%count : 0);

function cardChargeDueDate(date,card,index = 0){
  const offset = Number(Number(date.slice(-2)) >= card.closingDay)
    + Number(card.dueDay < card.closingDay);
  return cardMonthDay(date,offset+index,card.dueDay);
}

const cardInvoiceMonth = new Intl.DateTimeFormat('pt-BR',{month:'short',timeZone:'UTC'});

async function loadCards(){
  if(appMode !== 'demo') return apiRequest('/api/cards');
  let totalLimit = 0n, currentInvoice = 0n, availableLimit = 0n, activeCount = 0;
  const items = demoCards.map(card=>{
    const cycle = demoCardCycle(localCalendarDate(),card);
    let used = demoCardCents(card.currentInvoice), invoice = used;
    for(const entry of entries){
      if(entry.cardId !== card.id || entry.status === 'Pago') continue;
      used += BigInt(entry.amount);
      const inCurrentInvoice = entry.cardPurchaseDate ? entry.date.slice(0,7) === cycle.invoiceMonth
        : entry.date > cycle.start && entry.date <= cycle.end;
      if(inCurrentInvoice) invoice += BigInt(entry.amount);
    }
    const limit = demoCardCents(card.creditLimit), available = limit - used;
    if(card.active){
      totalLimit += limit;
      currentInvoice += invoice;
      availableLimit += available;
      activeCount++;
    }
    return {...card,currentInvoice:Number(invoice)/100,availableLimit:Number(available)/100,
      utilizedPercent:limit ? Number(used)/Number(limit)*100 : 0,invoiceStatus:cycle.closed ? 'closed' : 'open'};
  });
  return {items,summary:{totalLimit:Number(totalLimit)/100,currentInvoice:Number(currentInvoice)/100,
    availableLimit:Number(availableLimit)/100,activeCount,
    utilizedPercent:totalLimit ? Number(totalLimit-availableLimit)/Number(totalLimit)*100 : 0}};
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
  if(method === 'DELETE'){
    demoCards = demoCards.filter(card=>card.id !== id);
    entries = entries.map(entry=>entry.cardId === id ? {...entry,cardId:null} : entry);
  }
  else if(id) demoCards = demoCards.map(card=>card.id === id ? {...card,...body} : card);
  else demoCards.push({...cardDefault,...body,id:nextDemoCardId++,currentInvoice:'0.00',invoiceStatus:'open'});
}

function mountCards(focus){
  const epoch = accountEpoch;
  let filter = 'all', items = [], editing = null, busy = false;
  main.innerHTML = `
    <section class="cards-view-content">
      <div class="cards-heading"><div><h1 tabindex="-1">Meus Cartões</h1>
        <p>Gerencie seus cartões de crédito, acompanhe faturas e controle seus limites.</p></div>
        <button type="button" class="cards-primary" data-card-action="add" aria-controls="cards-editor">${cardIcon('add_card')} Cadastrar novo cartão</button>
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
          <div class="cards-purchase">
            ${cardIcon('shopping_cart')}
            <strong>Novo lançamento no cartão</strong>
            <span>Registre uma nova compra à vista ou parcelada em um dos seus cartões cadastrados.</span>
            <button type="button" class="cards-primary" data-card-action="purchase" aria-controls="cards-purchase-form" aria-expanded="false">${cardIcon('add')} Lançar compra</button>
          </div>
        </section>
        <form id="cards-purchase-form" class="cards-editor cards-purchase-form" aria-labelledby="cards-purchase-title" novalidate hidden>
          <div class="cards-editor-heading cards-purchase-heading">
            ${cardIcon('receipt_long')}
            <div><h2 id="cards-purchase-title">Lançar no Cartão</h2><p>Registre compras à vista ou parceladas.</p></div>
            <button type="button" class="cards-editor-close" data-card-action="close-purchase" aria-label="Fechar formulário de compra">×</button>
          </div>
          <fieldset>
            <fieldset class="cards-purchase-kind">
              <legend>Tipo de lançamento</legend>
              <div>
                <label><input type="radio" name="purchaseKind" value="purchase" checked><span>Compra à vista / parcelada</span></label>
                <label><input type="radio" name="purchaseKind" value="recurring"><span>Assinatura / Recorrente mensal</span></label>
              </div>
            </fieldset>
            <label>Descrição da compra<input name="description" required maxlength="80" placeholder="Ex: Supermercado, iFood, Amazon..."></label>
            <div class="cards-form-pair">
              <label>Cartão selecionado<select name="cardId" required aria-describedby="cards-purchase-hint"></select></label>
              <label>Categoria<select name="category" required><option value="">Selecione</option>${options(categories.Despesa,'')}</select></label>
            </div>
            <p id="cards-purchase-hint"></p>
            <label>Valor total da compra<input name="amount" required inputmode="numeric" maxlength="24" placeholder="R$ 0,00"></label>
            <div class="cards-alert cards-installment-summary">
              <div><strong data-purchase-summary-title>Parcelamento</strong><output></output></div>
              <p>As parcelas serão lançadas automaticamente nas próximas faturas.</p>
              <p data-purchase-due role="status"></p>
            </div>
            <div class="cards-form-pair">
              <label data-purchase-installments>Parcelas<input type="number" name="installments" min="1" max="120" step="1" value="1"></label>
              <label>Data da compra<input name="date" type="date" min="0001-01-01" max="9999-12-31" required></label>
            </div>
            <button type="submit" class="cards-primary" data-purchase-submit disabled>${cardIcon('check_circle')} Lançar na Fatura</button>
            <button type="button" data-card-action="clear-purchase">Limpar campos</button>
          </fieldset>
          <p class="cards-error" role="alert"></p>
        </form>
        <form id="cards-editor" class="cards-editor" aria-labelledby="cards-editor-title" hidden>
          <div class="cards-editor-heading">
            <h2 id="cards-editor-title">${cardIcon('credit_card')} <span>Cadastrar cartão</span></h2>
            <button type="button" class="cards-editor-close" data-card-action="close" aria-label="Fechar formulário">×</button>
          </div>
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
  const editor = find('#cards-editor');
  const fields = editor.elements;
  const purchase = find('#cards-purchase-form');
  const purchaseTrigger = find('[data-card-action="purchase"]');
  const purchaseClose = purchase.querySelector('[data-card-action="close-purchase"]');
  const purchaseFields = purchase.elements;
  const purchaseControls = purchase.querySelector('fieldset');
  const purchaseError = purchase.querySelector('.cards-error');
  const purchaseSubmit = find('[data-purchase-submit]');
  const purchaseHint = find('#cards-purchase-hint');
  const editorTitle = find('#cards-editor-title');
  const editorClose = editor.querySelector('.cards-editor-close');
  const collection = find('.cards-collection');
  let editorTrigger;
  const notice = find('.cards-notice');
  const retry = find('[data-card-action="retry"]');
  const error = editor.querySelector('.cards-error');
  const installmentField = purchaseFields.installments;
  const recurringPurchase = () => purchaseFields.purchaseKind.value === 'recurring';
  const purchaseSummary = purchase.querySelector('.cards-installment-summary');
  const purchaseDue = purchaseSummary.querySelector('[data-purchase-due]');
  function updatePurchaseDue(){
    const date = purchaseFields.date;
    const card = items.find(item=>String(item.id) === purchaseFields.cardId.value && canChargeCard(item));
    let message = '';
    if(card && date.value && date.validity.valid){
      const due = cardChargeDueDate(date.value,card);
      if(!due.startsWith('+')){
        const [year,month,day] = due.split('-');
        const label = cardInvoiceMonth.format(new Date(due+'T00:00:00Z')).replace(/\.$/,'');
        message = '1ª cobrança na fatura de '+label[0].toUpperCase()+label.slice(1)+'/'+year+' (venc. '+day+'/'+month+')';
      }
    }
    if(purchaseDue.textContent !== message) purchaseDue.textContent = message;
  }
  function purchaseInstallments(){
    return installmentField.validity.valid && installmentField.value ? installmentField.valueAsNumber : 1;
  }
  function updateInstallments(){
    const cents = parseCents(purchaseFields.amount.value) ?? 0;
    const recurring = recurringPurchase();
    installmentField.disabled = recurring;
    installmentField.closest('label').hidden = recurring;
    purchaseSummary.querySelector('[data-purchase-summary-title]').hidden = recurring;
    purchaseSummary.querySelector('p').textContent = recurring
      ? 'Será lançada automaticamente nas faturas mensais até você cancelar.'
      : 'As parcelas serão lançadas automaticamente nas próximas faturas.';
    const output = purchaseSummary.querySelector('output');
    if(recurring){
      output.value = 'Cobrança recorrente · R$ '+formatEntryAmount(cents)+'/mês';
      return;
    }
    const count = purchaseInstallments();
    const amount = 'R$ '+formatEntryAmount(Math.round(cents/count));
    output.value = count+'x de '+amount+(count === 1 ? ' à vista' : ' sem juros');
  }
  function resetPurchase(){
    purchase.reset();
    purchaseFields.date.value = localCalendarDate();
    purchaseError.textContent = '';
    updateInstallments();
    updatePurchaseDue();
  }
  function showPanel(panel, field){
    panel.hidden = false;
    field.focus({preventScroll:true});
    if(panel.offsetTop > collection.offsetTop){
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
      panel.scrollIntoView({behavior,block:'start'});
    }
  }
  function openPurchase(){
    closeEditor(false);
    if(purchase.hidden) resetPurchase();
    purchaseTrigger.setAttribute('aria-expanded','true');
    showPanel(purchase,purchaseFields.description);
  }
  function closePurchase(restoreFocus = true){
    if(purchase.hidden) return;
    purchase.hidden = true;
    purchaseTrigger.setAttribute('aria-expanded','false');
    if(restoreFocus) purchaseTrigger.focus();
  }
  function updatePurchaseCards(){
    const select = purchaseFields.cardId;
    const selected = select.value;
    select.replaceChildren(new Option('Selecione',''));
    for(const card of items.filter(card=>card.active)){
      const option = new Option(card.name+' · •••• '+card.last4Digits+(card.isLocked ? ' (bloqueado)' : ''),String(card.id));
      option.disabled = card.isLocked;
      select.add(option);
    }
    if([...select.options].some(option=>option.value === selected && !option.disabled)) select.value = selected;
    const available = items.some(canChargeCard);
    purchaseSubmit.disabled = !available;
    purchaseHint.textContent = available ? '' : items.length
      ? 'Ative ou desbloqueie um cartão para lançar uma compra.' : 'Cadastre um cartão para lançar uma compra.';
    updatePurchaseDue();
  }
  const limitCents = () => Number(fields.creditLimit.value.replace(/\D/g,''));
  const updateAlert = () => {
    const percent = Number(fields.limitAlertPercent.value);
    editor.querySelector('.cards-alert output').value = percent+'% ('+format(Math.round(limitCents()*percent/100))+')';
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
  function openEditor(card, target, trigger){
    const tile = trigger.closest('[data-id]');
    editorTrigger = tile
      ? `[data-id="${tile.dataset.id}"] [data-card-action="${trigger.dataset.cardAction}"]`
      : '.cards-heading [data-card-action="add"]';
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
    closePurchase(false);
    showPanel(editor,fields[target]);
  }
  function focusEditorTrigger(selector){
    (find(selector) ?? find('.cards-heading [data-card-action="add"]')).focus();
  }
  function closeEditor(restoreFocus = true){
    if(editor.hidden) return;
    editor.hidden = true;
    editing = null;
    if(restoreFocus) focusEditorTrigger(editorTrigger);
  }
  function renderList(){
    const visible = items.filter(card=>filter === 'all' || card.invoiceStatus === filter);
    const list = find('.cards-list');
    list.innerHTML = visible.map(card=>cardTile(card,accountName())).join('')
      + (visible.length ? '' : '<p class="cards-empty">Nenhum cartão neste filtro.</p>');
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
      updatePurchaseCards();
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
    const focusAfterSave = action === 'salvar o cartão' ? editorTrigger : null;
    busy = true;
    editorClose.disabled = true;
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
      if(current() && focusAfterSave) focusEditorTrigger(focusAfterSave);
      else if(current() && id) (find(`[data-id="${id}"] [data-card-action]`) ?? find('.cards-heading [data-card-action="add"]')).focus();
    }catch(failure){
      if(current()) (action === 'salvar o cartão' ? error : notice).textContent = cardsFailure(failure,action);
    }finally{
      busy = false;
      if(current()){
        root.removeAttribute('aria-busy');
        editorClose.disabled = false;
        editor.querySelector('fieldset').disabled = false;
      }
    }
  }

  purchase.addEventListener('input',event=>{
    purchaseError.textContent = '';
    if(event.target === purchaseFields.amount){
      const cents = parseCents(event.target.value);
      if(cents !== null) event.target.value = 'R$ '+formatEntryAmount(cents);
    }
    updateInstallments();
    if(event.target === purchaseFields.cardId || event.target === purchaseFields.date) updatePurchaseDue();
  });
  purchase.addEventListener('change',event=>{
    if(event.target === purchaseFields.cardId || event.target === purchaseFields.date) updatePurchaseDue();
  });
  purchase.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy || purchase.hidden) return;
    const values = new FormData(purchase);
    const cardId = Number(values.get('cardId'));
    const amount = parseCents(values.get('amount'));
    const recurring = recurringPurchase();
    const installments = recurring ? 1 : purchaseInstallments();
    const date = values.get('date');
    const description = values.get('description').trim();
    const category = values.get('category');
    function reject(message,field){
      purchaseError.textContent = message;
      purchaseFields[field].focus();
    }
    const card = items.find(item=>Number(item.id) === cardId && canChargeCard(item));
    if(!card) return reject('Selecione um cartão ativo e desbloqueado.','cardId');
    if(!description) return reject('Informe a descrição da compra.','description');
    if(!categories.Despesa.includes(category)) return reject('Selecione uma categoria de despesa.','category');
    if(amount === null || amount < installments) return reject(recurring
      ? 'Informe um valor mensal de pelo menos R$ 0,01.' : 'Informe pelo menos R$ 0,01 por parcela.','amount');
    const chargeCount = recurring && appMode === 'demo' ? demoSubscriptionMonths : installments;
    if(!date || !purchaseFields.date.validity.valid || cardChargeDueDate(date,card,chargeCount-1).startsWith('+')) return reject('Informe uma data válida para todas as cobranças.','date');
    const record = {type:'Despesa',paymentMethod:'Cartão de crédito',status:'Pendente',
      cardId,amount,date,description,category,...(recurring ? {is_recurring:true} : {installments})};
    busy = true;
    purchaseControls.disabled = true;
    purchaseClose.disabled = true;
    purchaseError.textContent = '';
    root.setAttribute('aria-busy','true');
    notice.textContent = 'Lançando compra…';
    try{
      let listReady = true;
      if(appMode === 'demo'){
        if(scenario.value === 'empty'){entries = [];scenario.value = 'normal';}
        const {is_recurring, ...demoRecord} = record;
        const batch = demoBatch({...demoRecord,installments:chargeCount});
        batch.forEach((entry,index)=>{
          entry.cardPurchaseDate = date;
          entry.date = cardChargeDueDate(date,card,index);
          entry.amount = recurring ? amount : cardInstallmentAmount(amount,installments,index);
          if(recurring) entry.isRecurring = true;
          if(installments > 1) entry.description = description+' ('+(index+1)+'/'+installments+')';
        });
        entries.push(...batch);
      }else{
        const payload = await apiRequest('/api/transactions',record);
        if(accountEpoch !== epoch) return;
        const batch = (payload?.items ?? [payload?.item]).filter(Boolean).map(requireTransaction);
        const saved = new Map(batch.map(item=>[item.id,item]));
        entries = entries.filter(item=>!saved.has(item.id)).concat(batch.filter(item=>!deletingTransactionIds.has(item.id)));
        if(recurring || batch.length < installments){
          try{
            const list = await apiRequest('/api/transactions');
            if(accountEpoch !== epoch) return;
            entries = list.items.map(requireTransaction).filter(item=>!deletingTransactionIds.has(item.id));
          }catch(failure){
            if(accountEpoch !== epoch) return;
            if(failure.status === 401){expireAccount();return;}
            listReady = false;
          }
        }
      }
      if(!current()){
        if(location.hash === '#lancamentos' || location.hash === '#painel' || !location.hash) render(false);
        return;
      }
      closePurchase();
      await refresh();
      if(!current()) return;
      notice.textContent = 'Compra lançada.'+(retry.hidden ? '' : ' '+notice.textContent)
        +(listReady ? '' : ' A lista de lançamentos ainda não pôde ser atualizada.');
    }catch(failure){
      if(accountEpoch === epoch && failure.status === 401){expireAccount();return;}
      if(!current()) return;
      notice.textContent = '';
      purchaseError.textContent = failure.status === 409 ? 'Cartão indisponível. Selecione outro cartão.'
        : failure.status === 400 ? 'Confira os dados da compra e tente novamente.'
        : 'Não foi possível confirmar a compra. Confira os lançamentos antes de reenviar.';
    }finally{
      busy = false;
      if(current()){
        purchaseControls.disabled = false;
        purchaseClose.disabled = false;
        root.removeAttribute('aria-busy');
      }
    }
  });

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
    if(editor.hidden || busy) return;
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
    mutate(editing ? Number(editing.id) : null,editing ? 'PATCH' : 'POST',payload,'salvar o cartão',()=>closeEditor(false));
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
    if(action === 'purchase') return openPurchase();
    if(action === 'close-purchase') return closePurchase();
    if(action === 'clear-purchase'){
      resetPurchase();
      return purchaseFields.description.focus();
    }
    if(action === 'add') return openEditor(null,'name',button);
    if(action === 'reset' || action === 'close') return closeEditor();
    const card = items.find(item=>Number(item.id) === Number(button.closest('[data-id]')?.dataset.id));
    if(!card) return;
    if(action === 'edit' || action === 'limit') return openEditor(card,action === 'edit' ? 'name' : 'creditLimit',button);
    if(action === 'lock') return void mutate(card.id,'PATCH',{isLocked:!card.isLocked},'alterar o bloqueio',()=>{
      if(editing?.id === card.id) editing = {...editing,isLocked:!card.isLocked};
    });
    if(action === 'delete'){
      const dialog = find('.cards-delete');
      dialog.returnValue = '';
      dialog.addEventListener('close',()=>{
        if(current() && dialog.returnValue === 'delete') mutate(card.id,'DELETE',undefined,'excluir o cartão',()=>{
          if(editing?.id === card.id) closeEditor(false);
        });
      },{once:true});
      dialog.showModal();
    }
  });
  resetPurchase();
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
