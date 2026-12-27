/** Synthetic, API-mocked browser acceptance. No real accounts, provider calls or writes. */
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { universalWorkoutExample } = require('../src/lib/universal-workout-example.ts');
const { buildUniversalWorkoutCard } = require('../src/lib/universal-workout-card-server.ts');
const base = process.env.JMM_UI_TEST_BASE || 'http://127.0.0.1:3230';
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(base), 'Only an isolated loopback app is allowed');
const dir = '.local/jmm-live-repair-browser'; mkdirSync(dir, { recursive: true });
const results = [], errors = [], unexpected = [], geometry = [];
const { historySafeLocalReply } = require('../src/lib/ai-data-policy.ts');
const { calendarWorkoutView } = require('../src/lib/calendar-workouts.ts');
const today = new Date().toISOString().slice(0, 10);
const reason = "Training is on hold until today's safety, recovery and available-time answers are known. Missing: sleep, soreness, motivation, energy, stress, sick, newPain, urgentSymptoms, availableMin. Unknown or skipped answers are not evidence of readiness. No device data is required.";
async function openChatOptions(page,es) {
  const options=page.getByRole('button',{name:es?'Opciones del chat':'Chat options',exact:true});
  if(await options.getAttribute('aria-expanded')!=='true')await options.click();
}
function fixtures(language) {
  const source = universalWorkoutExample(language);
  source.session.dateLocal = today;
  const card = buildUniversalWorkoutCard({ ...source.session, title: 'Synthetic saved training with a long review explanation', verdict: 'blocked', reason, durationMin: 0, exactTimeSeconds: null, steps: [], capability: { ...source.session.capability, available: false, reason } }, null, language);
  const daily = JSON.parse(readFileSync('src/components/daily-training/sample-session.json', 'utf8'));
  daily.language = language; daily.workoutCard = card; daily.blocks = [];
  daily.session = { ...daily.session, id: source.session.id, dateLocal: today, sport: 'run', title: card.session.title, subtitle: reason, totalMinutes: 0, verdict: 'blocked', sourceRevision: card.session.revision, capability: card.session.capability };
  daily.completion = { focusReady: false, submittedAt: null, actual: null };
  daily.sessions = [{ id: source.session.id, title: card.session.title, sport: 'run', startTime: null }];
  const { title, sport, dateLocal, timezone, durationMin, exactTimeSeconds, steps } = source.session;
  const preview = { kind: 'saved_plan_preview', sessionId: source.session.id, available: true, reason: 'Synthetic saved plan preview only.', session: { title, sport, dateLocal, timezone, durationMin, exactTimeSeconds, steps: steps.map(({name,seconds,zone,phase,endpoint,target,note,group,componentSport})=>({name,seconds,zone,phase,endpoint,target,...(note?{note}:{}),...(group?{group}:{}),...(componentSport?{componentSport}:{})})) } };
  const workout = { id: source.session.id, title: card.session.title, date: `${today}T12:00:00Z`, sport: 'run', durationMin: 56, intensity: 'z2', completed: false, approved: false, planned: true, type: 'endurance', prescription: null, startTime: null, feedbackStatus: null };
  const plan = { id: 'synthetic-plan', name: 'Synthetic saved cycle', status: 'active', startDate: `${today}T12:00:00Z`, weeks: 12, days: [{ id: 'synthetic-day', date: `${today}T12:00:00Z`, week: 1, dayOff: false, sessions: [workout] }] };
  return { card, daily, preview, plan, user: { id: 'synthetic-athlete', name: 'Synthetic athlete', email: 'athlete@example.invalid', role: 'athlete', language, timezone: 'UTC', onboarded: true } };
}
async function main() {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
  try {
    for (const language of ['en','es']) {
      const context=await browser.newContext({viewport:{width:390,height:844}});
      const page=await context.newPage(),f=fixtures(language);
      const day='2027-01-09';
      let state='original';
      await page.route('**/api/**',route=>{
        const request=route.request(),url=new URL(request.url());
        if(request.method()!=='GET') unexpected.push(request.method()+' '+url.pathname);
        if(url.pathname==='/api/auth/me') return route.fulfill({json:{user:{...f.user,nolioBridge:true}}});
        if(url.pathname==='/api/nolio/day'){
          if(state==='offline') return route.fulfill({status:503});
          const sessions=state==='deleted'?[]:[{id:'ptrn_42',name:'Synthetic '+state,header:'Running · 43:00 min · 3.2 km',
            description:state==='revised'?'Trote fácil, brazos, tobillos y balanceos. A-skip, B-skip, rectas.':'Brazos y progresivos. Antes: agua. Después: recuperación.',links:[],
            steps:[{phase:'work',seconds:0,text:'400 m · RPE 6'},{phase:'rest',seconds:90,text:'1:30 min · LAP'}]}];
          return route.fulfill({json:{day:url.searchParams.get('day')||today,userId:f.user.id,sessions}});
        }
        return route.fulfill({json:{}});
      });
      await page.goto(base+'/today?day='+day);
      await page.getByRole('heading',{name:'Synthetic original'}).waitFor();
      assert.equal(await page.locator('input[type=date]').inputValue(),day);
      assert.equal(await page.locator('article figure svg').count(),2);
      await page.getByText('1:30 min · LAP',{exact:true}).waitFor();
      const refresh=page.getByRole('button',{name:language==='es'?'Actualizar':'Refresh',exact:true});
      state='revised';await refresh.click();await page.getByText('Synthetic revised',{exact:true}).waitFor();
      const figures=page.locator('article figure');
      assert.deepEqual(await figures.locator('figcaption').allTextContents(),language==='es'
        ? ['Trote fácil','Brazos','Tobillos','Balanceos','A-skip','B-skip','Rectas']
        : ['Easy jog','Arms','Ankles','Leg swings','A-skip','B-skip','Strides']);
      assert.equal(await figures.locator('svg').count(),7);
      assert.ok(await figures.evaluateAll(nodes=>nodes.every(n=>n.getBoundingClientRect().right<=innerWidth)));
      state='deleted';await refresh.click();await page.getByText(/No Nolio sessions|Sin sesiones en Nolio/).waitFor();
      state='offline';await refresh.click();await page.getByText(/Plan unavailable|No se pudo verificar el plan/).waitFor();
      assert.equal(await page.locator('article').count(),0);
      results.push({language,width:390,nolioSnapshot:'pass'});
      await context.close();
    }
    for (const language of ['en', 'es']) for (const width of [390, 412, 1173, 1600]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.addInitScript(() => {
        window.__speechMode = 'denied';
        class SyntheticSpeech {
          start() { if (window.__speechMode === 'denied') throw new DOMException('Synthetic denial', 'NotAllowedError'); this.onresult?.({results:[{isFinal:true,0:{transcript:'Synthetic reviewed question',confidence:1}}]}); this.onend?.(); }
          stop() { this.onend?.(); } abort() {}
        }
        window.SpeechRecognition = SyntheticSpeech;
        window.webkitSpeechRecognition = SyntheticSpeech;
      });
      const page = await context.newPage(), f = fixtures(language);
      const recoveryMessage = language === 'es'
        ? 'Hice una sesión dura de bici y carrera ayer. Me pesan las piernas y dormí mal.'
        : 'I finished a hard bike-run brick yesterday. My legs feel heavy and I slept poorly.';
      const garminMessage = language === 'es' ? 'Mi entrenamiento no aparece en Garmin Connect.' : 'My workout is not in Garmin Connect.';
      const history = Array.from({length:12},(_,i)=>({id:'old-'+i,role:i%2?'assistant':'user',source:'local',content:'Synthetic earlier conversation '.repeat(12),createdAt:new Date().toISOString()})); let sends = 0;
      page.on('pageerror', error => errors.push(String(error)));
      let planRelease, profileFailure = false, todayState = "error", todayReads = 0, cardReads = 0; const selectedDailyReads=[];
      await page.route('**/api/**', async route => {
        const url = new URL(route.request().url()), path = url.pathname;
        if (route.request().method() === 'POST' && path === '/api/assistant') {
          const input = route.request().postDataJSON(); sends++;
          assert.equal(input.externalConsent, false); assert.ok(input.clientRequestId);
          const answer = historySafeLocalReply('',language,true);
          const localReview = input.message === recoveryMessage ? 'recovery' : input.message === garminMessage ? 'garmin' : undefined;
          history.push({id:'synthetic-user-'+sends,role:'user',content:input.message,createdAt:new Date().toISOString(),source:'text',clientRequestId:input.clientRequestId},{id:'synthetic-assistant-'+sends,role:'assistant',needsHumanReview:true,content:answer,createdAt:new Date().toISOString(),source:'local',localReview});
          return route.fulfill({json:{ok:true,conversation:{id:'synthetic-conversation',messages:history},proposal:null}});
        }
        if (route.request().method() !== 'GET') { unexpected.push(`${route.request().method()} ${path}`); return route.fulfill({status: 500, json: { error: 'Mutations are forbidden in this fixture' }}); }
        if (path === '/api/connectors/garmin/preferences') return route.fulfill({json:{available:true,receipts:[{sessionId:f.card.session.id,date:today,status:'published',stage:'schedule_verified',deviceReceived:false}]}});
        if (path === '/api/auth/me') return route.fulfill({json:{user:f.user}});
        if (path === '/api/today') { todayReads++; return route.fulfill(todayState === 'error' ? {status:503,json:{error:'Synthetic unavailable'}} : {json:{date:today,sessions:todayState === 'empty' ? [] : [{id:f.card.session.id,title:f.card.session.title,sport:f.card.session.sport}]}}); }
        if (path === '/api/assistant') return route.fulfill({json:{ok:true,conversation:{id:'synthetic-conversation',messages:history},proposal:null,sessions:[{id:f.card.session.id,title:f.card.session.title,sport:f.card.session.sport,date:today}],capabilities:{externalAi:false,imageUnderstanding:false,textProvider:null,imageProvider:null}}});
        if (path === '/api/v1/training/today') { selectedDailyReads.push(url.searchParams.get('sessionId')); return route.fulfill({json:f.daily}); }
        if (path.endsWith('/preview')) return route.fulfill({json:f.preview});
        if (path.endsWith('/card')) {cardReads++;return route.fulfill({json:f.card});}
        if (path === '/api/plan') { if (planRelease) await planRelease; return route.fulfill({json:{plans:[f.plan],cycle:{weeks:[]}}}); }
        if (path === '/api/profile') return route.fulfill(profileFailure ? {status:503,json:{error:'Synthetic profile unavailable'}} : {json:{profile:{goal:'run-only'},zones:null,setup:{planWeeks:12},planningReadiness:{ready:false,missing:[],review:[]}}});
        return route.fulfill({json:{ok:true}});
      });
      await page.goto(`${base}/coach`);
      const textarea = page.locator('.coach-chat-composer textarea'); await textarea.waitFor({state:'visible'});
      await page.getByRole('heading',{name:'JMM Koach',level:2,exact:true}).waitFor({state:'visible'});
      await page.waitForFunction(()=>document.querySelector('textarea')?.disabled===false);
      assert.equal(await textarea.isDisabled(), false, 'Composer becomes usable');
      const chatBox=await page.locator('.coach-chat-page').boundingBox(),routeBox=await page.locator('.coach-chat-route').boundingBox();
      assert.ok(routeBox&&routeBox.width===width&&routeBox.y===0&&routeBox.height===900,'Dedicated chat fills the browser viewport');
      assert.ok(chatBox&&chatBox.width>=width-32,'Chat does not retain the former desktop width cap');
      assert.equal(await page.getByRole('button',{name:language==='es'?'Opciones del chat':'Chat options',exact:true}).getAttribute('aria-expanded'),'false');
      assert.equal(await page.getByRole('region',{name:language==='es'?'Opciones del chat':'Chat options',exact:true}).isVisible(),false,'Optional controls start collapsed');
      assert.equal(await page.getByRole('region',{name:language==='es'?'Comandos y revisión del coach':'Coach commands and review',exact:true}).count(),0,'No empty dashboard/tool shell occupies the timeline');
      assert.equal(await page.getByRole('button', {name: language === 'es' ? /^Enviar mensaje$/ : /^Send message$/}).isDisabled(), true, 'Empty submit stays disabled');
      const dictation = page.getByRole('button', {name: language === 'es' ? 'Micrófono' : 'Microphone', exact:true}).first();
      if (await dictation.count()) assert.equal(await dictation.isVisible(), true, 'Dictation entry is outside closed tools');
      else assert.match(await page.locator('body').innerText(), language === 'es' ? /dictado.*(?:disponible|compatible)/i : /dictation.*(?:available|supported)/i);
      await dictation.click();
      await page.getByRole('alert').filter({hasText: language === 'es' ? /micrófono/i : /microphone/i}).waitFor({state:'visible'});
      assert.equal(await textarea.isDisabled(), false, 'Denied microphone leaves typing available');
      await page.evaluate(() => { window.__speechMode = 'transcript'; });
      await dictation.click();
      const transcript = page.getByLabel(language === 'es' ? /Revisa y corrige la transcripción/ : /Review and correct the transcript/).first();
      await transcript.waitFor({state:'visible'});
      assert.equal(sends, 0, 'Dictation never auto-sends');
      assert.match(await textarea.inputValue(),/Synthetic reviewed question/,'Speech appears directly in the main message box');
      const reviewSend=page.getByRole('button',{name:language==='es'?'Enviar mensaje revisado':'Send reviewed message',exact:true});assert.equal(await reviewSend.isDisabled(),true,'Unreviewed voice cannot send');
      assert.equal(await page.getByRole('button',{name:language==='es'?'Micrófono':'Microphone',exact:true}).isDisabled(),true,'Retry cannot bypass pending transcript review');
      await transcript.fill(language==='es'?'Mi disponibilidad es 10 horas semanales':'My availability is 10 hours per week');
      assert.match(await textarea.inputValue(),/10/,'Transcript correction updates the main message draft');

      await page.getByRole('button',{name: language === 'es' ? /Descartar transcripción/ : /Discard transcript/}).click();
      await textarea.fill(language === 'es' ? 'Explica mi entrenamiento' : 'Explain my workout');
      assert.equal(await page.getByRole('button', {name: language === 'es' ? /^Enviar mensaje$/ : /^Send message$/}).isDisabled(), false, 'Typing enables submit without sending');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Coach has no horizontal overflow');
      await page.getByRole('button', {name: language === 'es' ? /^Enviar mensaje$/ : /^Send message$/}).click();
      await page.getByRole('list', {name:language === 'es' ? 'Historial de conversación' : 'Conversation history'}).getByText(language==='es'?/No se conserva un resumen/:/not retained in chat/).waitFor({state:'visible'});
      assert.equal(sends,1,'One explicit click produces one synthetic send');
      const reviewButton=page.getByRole('button',{name:language==='es'?'Ver entrenamiento de hoy':'Review today’s workout',exact:true});
      const reviewToday=async()=>{await openChatOptions(page,language==='es');await reviewButton.click();};
      await reviewToday();
      const privateReview=page.getByRole('region',{name:language==='es'?'Revisión protegida de hoy':'Protected today review',exact:true});
      await privateReview.getByRole('alert').waitFor();
      const privateRect=await privateReview.boundingBox();assert.ok(privateRect&&privateRect.y>=0&&privateRect.y<900,'Opening a card reveals it even after a long conversation');
      todayState='empty';
      await privateReview.getByRole('button',{name:language==='es'?'Reintentar':'Retry',exact:true}).click();
      await privateReview.getByText(language==='es'?/No hay sesiones guardadas/:/No saved sessions/).waitFor();
      await privateReview.getByRole('button',{name:language==='es'?'Cerrar tarjeta':'Close card',exact:true}).click();todayState='session';await reviewToday();
      await privateReview.getByRole('button',{name:f.card.session.title+' · '+f.card.session.sport,exact:true}).click();await privateReview.locator('.uwc').waitFor();
      assert.equal(sends,1,'Read-only card/retry never sends a chat message');
      await privateReview.getByRole('button',{name:language==='es'?'Cerrar tarjeta':'Close card',exact:true}).click();
      await textarea.fill(language==='es'?'Ayúdame con la alimentación de hoy.':"Help me with today's fueling.");
      await page.getByRole('button',{name:language==='es'?'Enviar mensaje':'Send message',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('.coach-chat-composer textarea')?.value==='');
      await privateReview.waitFor();assert.equal(sends,2,'Fueling question opens protected review despite a general human-help fallback');
      await privateReview.locator('.uwc').waitFor();assert.equal(todayReads,4,'Another conversation review reloads the current daily record');
      const refreshed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/today');await reviewToday();await refreshed;assert.equal(todayReads,5,'Repeated review clicks also refresh an open card');


      await privateReview.getByRole('button',{name:language==='es'?'Cerrar tarjeta':'Close card',exact:true}).click();
      const priorCardReads=cardReads;
      await textarea.fill(language==='es'?'Muestra mi historial de entrenamiento.':'Show my training history.');
      await page.getByRole('button',{name:language==='es'?'Enviar mensaje':'Send message',exact:true}).click();
      const inline=page.getByRole('region',{name:language==='es'?'Comandos y revisión del coach':'Coach commands and review',exact:true});
      const chosen=inline.getByRole('combobox',{name:language==='es'?'Sesión que quieres revisar':'Workout to review',exact:true});await chosen.waitFor();
      assert.equal(await chosen.inputValue(),'','History review never guesses which workout to display');
      assert.equal(cardReads,priorCardReads,'No workout record is loaded before explicit selection');
      await chosen.selectOption(f.card.session.id);await inline.locator('.uwc').waitFor();
      assert.equal(cardReads,priorCardReads+1);assert.equal(sends,3,'Selecting a protected record does not send its content as another chat turn');
      assert.equal(await page.getByRole('region',{name:language==='es'?'Opciones del chat':'Chat options',exact:true}).isVisible(),false,'Relevant inline tools work while optional controls remain closed');
      const inlineBox=await inline.boundingBox();assert.ok(inlineBox&&inlineBox.y>=0&&inlineBox.y<900,'Requested inline review is brought into the chat viewport');
      const rect=await textarea.boundingBox();assert.ok(rect&&rect.y>=0&&rect.y+rect.height<=900,'Composer remains in mobile/desktop viewport after card review');
      await page.screenshot({path:`${dir}/coach-${language}-${width}.png`});

      await textarea.fill(recoveryMessage);
      await page.getByRole('button', { name: language === 'es' ? 'Enviar mensaje' : 'Send message', exact: true }).click();
      const recovery = page.getByRole('region', { name: language === 'es' ? 'Revisión de recuperación' : 'Recovery review', exact: true });
      await recovery.waitFor({ state: 'visible' });
      assert.equal(await recovery.getByRole('link', { name: language === 'es' ? 'Revisar actividad reciente' : 'Review recent activity', exact: true }).getAttribute('href'), '/checkin#previous-session-heading');
      assert.equal(await recovery.getByRole('link', { name: language === 'es' ? 'Actualizar check-in' : 'Update check-in', exact: true }).getAttribute('href'), '/checkin#daily-questions');
      assert.equal(await privateReview.count(), 0, 'A recovery report opens the review handoff instead of a workout card');
      assert.equal(sends, 4, 'Only the explicitly submitted recovery message is sent');
      if (width === 390) await recovery.screenshot({ path: `${dir}/coach-recovery-${language}-${width}.png` });

      await textarea.fill(garminMessage);
      await page.getByRole('button', { name: language === 'es' ? 'Enviar mensaje' : 'Send message', exact: true }).click();
      const garmin = page.getByRole('region', { name: language === 'es' ? 'Estado de Garmin' : 'Garmin delivery status', exact: true });
      await garmin.getByRole('combobox').selectOption(f.card.session.id);
      await garmin.getByText(language === 'es' ? /recepción en el reloj sigue sin verificar/ : /Watch receipt is unverified/).waitFor();
      assert.match(await garmin.innerText(), language === 'es' ? /se verificó para este intento/ : /calendar schedule verified/);
      assert.equal(sends,5);
      if (width === 390) await garmin.screenshot({ path: `${dir}/coach-garmin-status-${language}-${width}.png` });

      await page.goto(`${base}/daily`);
      await page.locator('.uwc').first().waitFor({state:'visible'});
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Daily card has no horizontal overflow');
      const header = page.locator('.uwc-header').first();
      assert.doesNotMatch(await header.innerText(), /\b0\s*MIN\b/, 'Held duration is not displayed as a zero-minute workout');
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({path:`${dir}/daily-${language}-${width}.png`});
      const stats = await header.locator('.uwc-stats').evaluate(node => {
        const bounds = node.getBoundingClientRect(), walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), text = [];
        let entry;
        while ((entry = walker.nextNode())) {
          if (!entry.textContent.trim()) continue;
          const range = document.createRange(); range.selectNodeContents(entry);
          const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0 && rect.height > 0);
          if (!rects.length) continue; // Intentionally hidden compact status sub-label.
          const style = getComputedStyle(entry.parentElement);
          text.push({label:entry.textContent.trim(),fontSize:parseFloat(style.fontSize),lines:new Set(rects.map(rect=>Math.round(rect.top))).size,
            clipped:rects.some(rect=>rect.left < bounds.left - 1 || rect.right > bounds.right + 1)});
        }
        return {width:bounds.width,text};
      });
      geometry.push({language,width,stats});
      const visibleLabels = stats.text.map(item=>item.label);
      assert.ok(visibleLabels.includes(language === 'es' ? 'REVISAR' : 'REVIEW')
        && visibleLabels.includes(language === 'es' ? 'DURACIÓN · EN ESPERA' : 'DURATION · ON HOLD'),
        `Held duration and review labels remain visible: ${JSON.stringify(stats)}`);
      assert.ok(stats.text.length > 0 && stats.text.every(item=>item.lines === 1 && !item.clipped && item.fontSize >= 11),
        `Status labels must be readable single lines without clipping: ${JSON.stringify(stats)}`);
      let release; planRelease = new Promise(resolve=>{release=resolve}); profileFailure = true;
      await page.goto(`${base}/training`); await page.waitForTimeout(700);
      let body = await page.locator('body').innerText();
      assert.doesNotMatch(body, /No training plan yet|Aún no tienes un plan|0\/0/, 'Pending plan never pretends to be empty');
      release(); planRelease = null;
      await page.getByRole('region', {name: language === 'es' ? 'Ciclo de entrenamiento guardado' : 'Saved training cycle'}).waitFor({state:'visible'});
      body = await page.locator('body').innerText(); assert.match(body, /Synthetic saved cycle/, 'Plan survives profile failure');
      assert.match(body, language==='es'?/resumen de este ciclo anterior necesita revisión/:/older cycle summary needs review/, 'Optional legacy metadata is isolated with an honest review state');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Training has no horizontal overflow');
      await page.screenshot({path:`${dir}/training-${language}-${width}.png`});
      const logResult=page.getByRole('link',{name:language==='es'?'Registrar resultado':'Log result',exact:true});
      assert.equal(await page.getByRole('button',{name:'Done',exact:true}).count(),0,'A plan cannot be marked completed by an empty shortcut');
      assert.equal(await logResult.getAttribute('href'),`/daily?sessionId=${encodeURIComponent(f.card.session.id)}&feedback=1#workout-feedback`);
      const selectedResultRead=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/v1/training/today'&&new URL(response.url()).searchParams.get('sessionId')===f.card.session.id);
      await logResult.click();await selectedResultRead;
      const feedback=page.locator('#workout-feedback');await feedback.waitFor({state:'visible'});
      await page.getByLabel(language==='es'?'Minutos realizados (en blanco si no lo sabes)':'Actual minutes (leave blank if unknown)',{exact:true}).waitFor({state:'visible'});
      const feedbackBox=await feedback.boundingBox();assert.ok(feedbackBox&&feedbackBox.y>=0&&feedbackBox.y<400,'Result questions stay in the opening viewport after asynchronous data loads');
      assert.equal(await page.locator('.uwc').count(),0,'Result entry does not mount a preceding workout preview that can shift the form away');
      assert.ok(selectedDailyReads.includes(f.card.session.id),'Result logging resolves the selected owned session');
      assert.equal(await page.getByLabel(language==='es'?'Minutos realizados (en blanco si no lo sabes)':'Actual minutes (leave blank if unknown)',{exact:true}).inputValue(),'','Planned time is never copied into actual minutes');
      assert.equal(await page.getByRole('button',{name:language==='es'?'Guardar comentario del entrenamiento':'Save workout feedback',exact:true}).isVisible(),true);
      await page.screenshot({path:`${dir}/training-log-result-${language}-${width}.png`});
      results.push({language,width,coach:'pass',recoveryHandoff:'pass',heldCard:'pass',delayedPlanAndProfileFailure:'pass',legacyCycleMetadataRecovery:'pass',matchingResultFormWithoutMutation:'pass'});
      await context.close();
    }
    for (const language of ['en','es']) {
      const es=language==='es',context=await browser.newContext({viewport:{width:390,height:900}}),page=await context.newPage(),f=fixtures(language),messages=[];
      let sends=0;page.on('pageerror',e=>errors.push(String(e)));
      const capabilities={externalAi:true,personalDialogue:true,textProvider:'OpenAI',imageUnderstanding:false,imageProvider:null};
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});
        if(path==='/api/today')return route.fulfill({json:{date:today,sessions:[]}});
        if(path==='/api/assistant'&&req.method()==='GET')return route.fulfill({json:{ok:true,conversation:{id:'manual-dialogue',messages},capabilities,sessions:[]}});
        if(path==='/api/assistant'&&req.method()==='POST'){
          const input=req.postDataJSON();sends++;assert.equal(input.manualDialogueConsent,true);assert.equal(input.messageOrigin,'athlete_authored');assert.equal(input.externalConsent,true);assert.equal(input.textProviderConsent,'openai');assert.equal(input.image,undefined);assert.equal(input.profile,undefined);assert.equal(input.history,undefined);
          messages.push({id:'manual-user-'+sends,role:'user',source:'text',content:input.message,createdAt:new Date().toISOString(),clientRequestId:input.clientRequestId},{id:'manual-reply-'+sends,role:'assistant',source:'openai',content:sends===1?(es?'Revisemos tu objetivo y disponibilidad. ¿Cuál es tu prioridad?':"Let's review your goal and availability. What is your priority?"):(es?'Puedo ayudarte a preparar preguntas para una evaluación médica; no puedo diagnosticar una lesión.':'I can help prepare questions for a medical assessment; I cannot diagnose an injury.'),createdAt:new Date().toISOString()});
          return route.fulfill({json:{ok:true,conversation:{id:'manual-dialogue',messages},capabilities,mode:'coach_ai',externalStatus:'answered',dialogueAction:sends===1?'review_today':'none'}});
        }
        unexpected.push(req.method()+' '+path);return route.fulfill({status:500,json:{error:'Unexpected synthetic dialogue operation'}});
      });
      await page.goto(base+'/coach');await page.getByRole('textbox',{name:es?'Tu mensaje':'Your message',exact:true}).waitFor();
      const routeBounds=await page.locator('.coach-chat-route').boundingBox();assert.ok(routeBounds&&routeBounds.y===0&&routeBounds.height===900,'Coach uses the full viewport without app navigation');
      assert.equal(await page.getByRole('navigation',{name:es?'Navegación principal':'Main navigation',exact:true}).count(),0);
      const enableAi = page.getByText(es?'Activar chat con IA':'Enable AI chat',{exact:true});
      await enableAi.waitFor({state:'visible'});
      await enableAi.click();
      const consent=page.getByRole('checkbox',{name:es?/Permito enviar a OpenAI mis mensajes/:/Allow OpenAI to receive my own/});assert.equal(await consent.isChecked(),false);assert.equal(sends,0);await consent.check();
      const composer=page.getByRole('textbox',{name:es?'Tu mensaje':'Your message',exact:true});await composer.fill(es?'Ayúdame a desarrollar mi entrenamiento alrededor del trabajo.':'Help me develop my training around work.');await page.getByRole('button',{name:es?'Enviar mensaje':'Send message',exact:true}).click();
      await page.getByText(es?'Revisemos tu objetivo y disponibilidad. ¿Cuál es tu prioridad?':"Let's review your goal and availability. What is your priority?",{exact:true}).waitFor();
      await page.getByRole('region',{name:es?'Revisión protegida de hoy':'Protected today review',exact:true}).waitFor();
      await composer.fill(es?'¿Cómo podemos hablar de una lesión?':'How can we discuss an injury concern?');await page.getByRole('button',{name:es?'Enviar mensaje':'Send message',exact:true}).click();
      await page.getByText(es?'Puedo ayudarte a preparar preguntas para una evaluación médica; no puedo diagnosticar una lesión.':'I can help prepare questions for a medical assessment; I cannot diagnose an injury.',{exact:true}).waitFor();assert.equal(sends,2);
      await page.screenshot({path:dir+'/personal-dialogue-'+language+'-390.png'});
      await page.reload();await enableAi.click();assert.equal(await consent.isChecked(),false,'Personal consent resets on reload');assert.equal(sends,2);
      results.push({language,width:390,immersiveConversation:'pass',explicitManualDialogueConsent:'pass',followupAndProtectedReview:'pass',reloadConsentReset:'pass'});await context.close();
    }
    for (const language of ['en','es']) {
      const context=await browser.newContext({viewport:{width:390,height:900}}),page=await context.newPage(),f=fixtures(language);
      page.on('pageerror',error=>errors.push(String(error)));
      const es=language==='es',units=es?'metric':'imperial',messages=[];
      let proposal=null,savedReceipt=null,weight=70,writes=0,sends=0,todayReads=0;
      const payload=()=>({ok:true,conversation:{id:'synthetic-profile-chat',messages},proposal,receipt:savedReceipt,savedReceipt,displayUnits:units,unitPreference:'auto',capabilities:{externalAi:false,imageUnderstanding:false},sessions:[]});
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});
        if(path==='/api/today'){todayReads++;return route.fulfill({json:{date:today,sessions:[]}});}
        if(path==='/api/assistant'&&req.method()==='GET')return route.fulfill({json:payload()});
        if(path==='/api/assistant'&&req.method()==='POST'){
          const input=req.postDataJSON();sends++;assert.equal(input.externalConsent,false);
          const proposed=Number(/(\d+) kg/.exec(input.message)[1]);
          messages.push({id:`profile-user-${sends}`,role:'user',content:input.message,source:'text',createdAt:new Date().toISOString(),clientRequestId:input.clientRequestId},{id:`profile-reply-${sends}`,role:'assistant',content:es?'Revisa los valores. Todavía no se ha guardado nada.':'Review the values. Nothing has been saved.',source:'local',createdAt:new Date().toISOString()});
          proposal={id:`profile-proposal-${sends}`,revision:1,status:'pending',beforeValues:{weightKg:weight},candidates:[{id:`profile-weight-${sends}`,kind:'profile',field:'weightKg',value:proposed,unit:'kg',observedDate:today,source:'text',evidence:input.message,status:'proposed'}]};
          return route.fulfill({json:payload()});
        }
        if(path==='/api/assistant/confirm'){
          const input=req.postDataJSON();assert.equal(input.confirmed,true);assert.equal(input.expectedRevision,1);assert.equal(input.proposalId,proposal.id);assert.ok(input.idempotencyKey);assert.equal(input.candidates.length,1);assert.equal(input.candidates[0].unit,'kg');assert.ok(Math.abs(input.candidates[0].value-80)<0.00001);
          writes++;savedReceipt={id:'synthetic-profile-receipt',proposalId:proposal.id,confirmedAt:new Date().toISOString(),applied:[{candidateId:proposal.candidates[0].id,kind:'profile',field:'weightKg',previousValue:weight,value:input.candidates[0].value,source:'text',observedDate:today}],pendingActions:['review_checkin']};
          weight=input.candidates[0].value;proposal={...proposal,status:'confirmed',revision:2};return route.fulfill({json:{...payload(),applied:true}});
        }
        if(path==='/api/assistant/cancel'){
          assert.equal(req.postDataJSON().proposalId,proposal.id);proposal={...proposal,status:'cancelled',revision:2};return route.fulfill({json:{...payload(),applied:false,cancelled:true}});
        }
        if(req.method()==='GET')return route.fulfill({json:{ok:true}});
        unexpected.push(`${req.method()} ${path}`);return route.fulfill({status:500,json:{error:'Unexpected synthetic mutation'}});
      });
      await page.goto(`${base}/coach`);
      const send=page.getByRole('button',{name:es?'Enviar mensaje':'Send message',exact:true}),message=page.getByRole('textbox',{name:es?'Tu mensaje':'Your message',exact:true});
      await message.fill('My weight is 75 kg');await send.click();
      const card=page.getByRole('group',{name:es?'Peso corporal':'Body weight',exact:true});await card.waitFor();
      await openChatOptions(page,es);await page.getByRole('button',{name:es?'Ver entrenamiento de hoy':'Review today’s workout',exact:true}).click();
      await page.getByText(es?/No hay sesiones guardadas/:/No saved sessions/).waitFor();assert.equal(todayReads,1);

      assert.match(await card.innerText(),es?/70\.0 kg/:/154\.3 lb/);assert.match(await card.innerText(),es?/75\.0 kg/:/165\.3 lb/);assert.equal(writes,0);
      const edit=card.getByLabel(es?'Valor (kg)':'Value (lb)',{exact:true});assert.equal(await edit.isDisabled(),true);
      await card.getByRole('button',{name:es?'Editar':'Edit',exact:true}).click();await edit.fill(es?'80':'176.3696');
      await card.getByRole('checkbox',{name:es?'Incluir al confirmar':'Include in confirmation',exact:true}).check();
      const afterSaveRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/today');
      assert.equal(writes,0);await page.getByRole('button',{name:es?'Aprobar cambios (1)':'Approve changes (1)',exact:true}).click();await afterSaveRead;assert.equal(todayReads,2,'Verified confirmation refreshes an already open private card');
      await page.getByText(es?'Cambios guardados con comprobante':'Saved changes with receipt',{exact:true}).waitFor();assert.equal(writes,1);
      await page.reload();await page.getByText(es?'Cambios guardados con comprobante':'Saved changes with receipt',{exact:true}).waitFor();assert.equal(writes,1);
      await message.fill('My weight is 81 kg');await send.click();await page.getByRole('button',{name:es?'Cancelar':'Cancel',exact:true}).click();
      await page.getByText(es?'Propuesta descartada. Tus datos no han cambiado.':'Proposal dismissed. Your facts have not changed.',{exact:true}).waitFor();
      assert.equal(writes,1);assert.ok(Math.abs(weight-80)<0.00001);await page.getByRole('link',{name:es?'Revisar perfil guardado':'Revise saved profile',exact:true}).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`${dir}/profile-proposal-${language}-390.png`});
      results.push({language,width:390,profileProposalChosenUnits:'pass',noWriteBeforeApproval:'pass',editedExactApproval:'pass',savedReceiptReloadAndCancel:'pass'});await context.close();
    }
    for(const width of [390,412]) {
      const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),f=fixtures('en');
      page.on('pageerror',e=>errors.push(String(e)));
      const messages=[];let sends=0,shares=0;
      const capabilities={externalAi:true,textProvider:'OpenAI',imageUnderstanding:false,imageProvider:null};
      const session={id:'synthetic-action-session',title:'Synthetic review session',sport:'run',date:today};
      let proposal=null;
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});
        if(path==='/api/assistant'&&req.method()==='GET')return route.fulfill({json:{ok:true,capabilities,conversation:{id:'synthetic-review-chat',messages},proposal,sessions:[session],defaultSessionId:session.id}});
        if(path==='/api/assistant'&&req.method()==='POST') {
          const input=req.postDataJSON();sends++;
          assert.equal(input.externalConsent,true);assert.equal(input.textProviderConsent,'openai');assert.equal(input.sessionId,session.id);
          assert.equal(input.aiReplyMemoryConsent,undefined);
          messages.push({id:`action-user-${sends}`,role:'user',content:input.message,source:'text',createdAt:new Date().toISOString(),clientRequestId:input.clientRequestId});
          messages.push({id:`action-answer-${sends}`,role:'assistant',content:'Synthetic local review: check the proposed duration before confirming. Nothing has been saved.',source:'local',needsHumanReview:true,createdAt:new Date().toISOString()});
          if(sends===1)proposal={id:'synthetic-review-proposal',revision:1,status:'pending',candidates:[{id:'duration-change',kind:'workout_plan',field:'durationMin',value:30,unit:'min',observedDate:today,source:'text',evidence:input.message,sessionId:session.id,status:'proposed'}]};
          return route.fulfill({json:{ok:true,capabilities,conversation:{id:'synthetic-review-chat',messages},proposal,mode:'coach_local',externalStatus:'policy_local'}});
        }
        if(path==='/api/assistant/escalate'&&req.method()==='POST') {
          const input=req.postDataJSON();shares++;assert.equal(input.confirmed,true);assert.equal(input.notifyAdmin,false);assert.equal(input.sourceMessageId,'action-user-2');assert.equal(input.question,'Synthetic question reviewed for the human coach.');
          return route.fulfill({json:{ok:true,sharedMessageId:'synthetic-shared-question',notificationStatus:'not_requested'}});
        }
        unexpected.push(`${req.method()} ${path}`);return route.fulfill({status:500,json:{error:'Unexpected synthetic operation'}});
      });
      await page.goto(`${base}/coach`);
      await openChatOptions(page,false);await page.getByText('Optional tools: logging, images & AI',{exact:true}).click();
      const ai=page.getByLabel('Use OpenAI only for general education while this page is open',{exact:true});await ai.waitFor();
      assert.equal(await ai.isChecked(),false);await ai.check();
      const memory=page.getByLabel(/Also include up to two previous OpenAI replies/);assert.equal(await memory.count(),0);
      await page.getByRole('textbox',{name:'Your message',exact:true}).fill('Make this session half an hour');
      await page.getByRole('button',{name:'Send message',exact:true}).click();
      await page.getByText('Review 1 proposed facts · Not saved',{exact:true}).waitFor({state:'visible'});
      assert.equal(await page.getByRole('button',{name:'Approve changes (0)',exact:true}).isDisabled(),true);
      assert.equal(await page.getByLabel('Value (min)',{exact:true}).isVisible(),true,'Proposal is expanded without another click');
      assert.equal(await ai.isChecked(),true,'Page permission persists after a send');
      await page.getByRole('textbox',{name:'Your message',exact:true}).fill('Why do you recommend that?');await page.getByRole('button',{name:'Send message',exact:true}).click();
      await page.getByRole('list',{name:'Conversation history',exact:true}).getByText('Why do you recommend that?',{exact:true}).waitFor({state:'visible'});
      await page.getByRole('button',{name:'Ask a human coach',exact:true}).click();
      await page.getByLabel('Question for the coach',{exact:true}).fill('Synthetic question reviewed for the human coach.');
      await page.getByRole('button',{name:'Confirm and share question',exact:true}).click();
      await page.getByText(/Question saved for your authorized coaches and administrator/).waitFor({state:'visible'});
      assert.equal(sends,2);assert.equal(shares,1);assert.equal(await ai.isChecked(),true);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.screenshot({path:`${dir}/confirmed-actions-${width}.png`});
      await page.reload();await openChatOptions(page,false);await page.getByText('Optional tools: logging, images & AI',{exact:true}).click();await ai.waitFor();assert.equal(await ai.isChecked(),false);assert.equal(await memory.count(),0);
      results.push({width,confirmedActionReview:'pass',pageScopedAiConsent:'pass',legacyMemoryAbsent:'pass',humanHandoff:'pass'});
      await context.close();
    }
    {
      const context=await browser.newContext({viewport:{width:390,height:900}}),page=await context.newPage(),f=fixtures('en');let saves=0;
      let state={profile:{goal:'run-only'},zones:null,revision:'synthetic-profile-1',setupRevision:'synthetic-setup-1',setup:{planWeeks:12,restPreference:'level_default',confirmedAt:'2020-01-01T00:00:00.000Z'},planningReadiness:{ready:false,missing:[],review:[]}};
      page.on('pageerror',e=>errors.push(String(e)));
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/profile'&&req.method()==='PUT'){const b=req.postDataJSON();assert.deepEqual(Object.keys(b).sort(),['expectedRevision','expectedSetupRevision','setup','setupSection']);assert.equal(b.setupSection,'schedule');assert.deepEqual(b.setup,{restPreference:'no_fixed_rest'});saves++;state={...state,setupRevision:'synthetic-setup-2',setup:{...state.setup,restPreference:b.setup.restPreference}};return route.fulfill({json:{ok:true,...state}});}
        if(req.method()!=='GET'){unexpected.push(`${req.method()} ${path}`);return route.fulfill({status:500,json:{error:'Unexpected synthetic write'}});}
        if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});
        if(path==='/api/profile')return route.fulfill({json:state});
        if(path==='/api/plan')return route.fulfill({json:{plans:[f.plan],cycle:null}});
        if(path.endsWith('/preview'))return route.fulfill({json:f.preview});
        return route.fulfill({json:{ok:true}});
      });
      await page.goto(`${base}/training`);await page.getByText('Targets & rest days',{exact:true}).click();const choice=page.getByRole('combobox',{name:'Rest-day preference',exact:true});await choice.waitFor();await choice.selectOption('no_fixed_rest');await page.getByRole('button',{name:'Save rest-day preference',exact:true}).click();await page.getByText(/Preference saved. Preview and confirm a replacement plan/).waitFor();assert.equal(saves,1);assert.equal(state.setup.confirmedAt,'2020-01-01T00:00:00.000Z');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`${dir}/rest-preference-390.png`});
      await page.reload();await page.getByText('Targets & rest days',{exact:true}).click();await choice.waitFor();await page.waitForFunction(()=>{const el=document.querySelector('select[aria-label="Rest-day preference"]');return el&&!el.disabled;});assert.equal(await choice.inputValue(),'no_fixed_rest');results.push({width:390,restPreferenceSave:'pass',noSilentPlanReplacement:'pass'});await context.close();
    }
    for(const language of ['en','es']) {
      const es=language==='es',context=await browser.newContext({viewport:{width:390,height:900}}),page=await context.newPage(),f=fixtures(language);
      let invalidPreview=true,invalidSave=true,savedPlan=null,previews=0,saves=0;
      page.on('pageerror',e=>errors.push(String(e)));
      const planPreview={ok:true,previewToken:'a'.repeat(64),warning:'Synthetic reviewed preview only.',doubleDayAgreementRequired:false,eventTradeoffAgreementRequired:false,
        preview:{distance:'run-only',weeks:4,startDate:`${today}T12:00:00Z`,weeklyBudgetMin:120,existingPlans:0,weeksPreview:Array.from({length:4},(_,index)=>({week:index+1,theme:'Foundation',totalMinutes:56,restDaySlots:[1,2,3,4,5,6],sessions:[{daySlot:0,title:'Synthetic saved session',sport:'run',zone:'z2',minutes:56,steps:[{name:'Familiar easy work',zone:'z2',seconds:3360}]}]}))}};
      await page.route('**/api/**',async route=>{
        const req=route.request(),path=new URL(req.url()).pathname;
        if(path==='/api/plan/generate'&&req.method()==='POST') {
          const body=req.postDataJSON();assert.equal(body.distance,'run-only');assert.equal(body.weeks,'4');
          if(body.preview===true){previews++;return route.fulfill({json:invalidPreview?{ok:true}:planPreview});}
          saves++;assert.equal(body.previewToken,planPreview.previewToken);
          if(invalidSave)return route.fulfill({json:{ok:true}});
          await new Promise(resolve=>setTimeout(resolve,150));
          savedPlan={...f.plan,id:'synthetic-confirmed-plan',name:'Confirmed synthetic cycle',weeks:4};
          return route.fulfill({json:{ok:true,plan:{id:savedPlan.id,name:savedPlan.name,sessions:savedPlan.days.flatMap(day=>day.sessions.map(session=>({...session,userId:f.user.id})))}}});
        }
        if(req.method()!=='GET'){unexpected.push(`${req.method()} ${path}`);return route.fulfill({status:500,json:{error:'Unexpected synthetic write'}});}
        if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});
        if(path==='/api/plan')return route.fulfill({json:{plans:savedPlan?[savedPlan]:[],cycle:null}});
        if(path==='/api/profile')return route.fulfill({json:{profile:{goal:'run-only'},zones:null,setup:{planWeeks:4},planningReadiness:{ready:true,missing:[],review:[]}}});
        if(path.endsWith('/preview'))return route.fulfill({json:f.preview});
        if(path.endsWith('/card'))return route.fulfill({json:f.card});
        return route.fulfill({json:{ok:true}});
      });
      await page.goto(`${base}/training`);
      const previewButton=page.getByRole('button',{name:es?'Vista previa del plan':'Preview Plan',exact:true});
      await previewButton.waitFor();await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>/Preview Plan|Vista previa del plan/.test(button.textContent)&&!button.disabled));
      await previewButton.click();await page.getByRole('alert').filter({hasText:es?/estructura de la vista previa/:/preview structure/}).waitFor();
      assert.equal(await page.getByRole('region',{name:'Plan preview',exact:true}).count(),0,'Malformed 2xx preview never reaches confirmation');assert.equal(saves,0);
      invalidPreview=false;await previewButton.click();const confirm=page.getByRole('button',{name:es?'Confirmar y guardar este plan':'Confirm and save this plan',exact:true});await confirm.waitFor();
      await confirm.click();await page.getByRole('alert').filter({hasText:es?/confirmar el guardado/:/save could not be confirmed/}).waitFor();
      assert.equal(savedPlan,null);assert.equal(await confirm.count(),0,'Uncertain saves require fresh review before another confirmation');assert.equal(await page.getByText(/Your structured training cycle is saved|Tu ciclo estructurado está guardado/).count(),0);
      invalidSave=false;await previewButton.click();await confirm.waitFor();await confirm.dblclick();
      await page.getByText(/Your structured training cycle is saved|Tu ciclo estructurado está guardado/).waitFor();
      const saved=page.getByRole('region',{name:es?'Ciclo de entrenamiento guardado':'Saved training cycle',exact:true});await saved.getByText('Confirmed synthetic cycle',{exact:true}).waitFor();
      const details=page.getByRole('button',{name:new RegExp((es?'Detalles del entrenamiento':'Workout details')+':')});assert.equal(await details.getAttribute('aria-expanded'),'true','New plan automatically exposes the next saved session');
      assert.equal(previews,3);assert.equal(saves,2);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await page.screenshot({path:`${dir}/training-confirmed-${language}-390.png`});
      await page.reload();await saved.getByText('Confirmed synthetic cycle',{exact:true}).waitFor();assert.equal(saves,2,'Reload never repeats plan assignment');
      results.push({language,width:390,invalidPreviewRejected:'pass',unconfirmedSaveNeverClaimsSuccess:'pass',confirmedPlanReload:'pass',duplicateConfirmGuard:'pass',nextSessionExpanded:'pass'});await context.close();
    }
    for(const width of [390,1173]){
      const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage(),f=fixtures('en');page.on('pageerror',e=>errors.push(String(e)));
      const primary={...f.plan.days[0].sessions[0],userId:f.user.id,source:'manual',planDay:{plan:{id:f.plan.id,status:'active',userId:f.user.id}}};
      const secondary={...primary,id:'synthetic-secondary',title:'Synthetic second easy practice',durationMin:18};
      const old={...primary,id:'synthetic-old',title:'Obsolete duplicate session',planDay:{plan:{id:'synthetic-archived',status:'archived',userId:f.user.id}}};
      const sources=['strava','whoop'].map((source,i)=>({...primary,id:`synthetic-${source}`,title:`Synthetic ${source} source`,source,planDay:null,planned:false,completed:true,actualDurationMin:40+i,date:`${today}T08:00:00Z`}));
      const view=calendarWorkoutView([primary,secondary,old,...sources],f.user.id,f.plan.id);assert.equal(view.hiddenUnperformed,1);
      f.plan.days[0].sessions=[primary,secondary];
      await page.route('**/api/**',async route=>{const req=route.request(),url=new URL(req.url()),path=url.pathname;if(req.method()!=='GET'){unexpected.push(`${req.method()} ${path}`);return route.fulfill({status:500,json:{error:'Unexpected synthetic write'}});}if(path==='/api/auth/me')return route.fulfill({json:{user:f.user}});if(path==='/api/calendar')return route.fulfill({json:{events:[],races:[],...view,calendarReview:view,plan:f.plan}});if(path==='/api/plan/preview'){assert.equal(url.searchParams.get('sessionId'),primary.id);return route.fulfill({json:{...f.preview,sessionId:primary.id}});}return route.fulfill({json:{ok:true}});});
      await page.goto(`${base}/calendar`);const agenda=page.getByRole('region',{name:'Training agenda',exact:true});await agenda.waitFor();assert.equal(await page.getByText(/Possible device copies are bundled for review/).count(),0);assert.equal(await page.locator('main footer').count(),0);assert.equal(await page.getByText('Obsolete duplicate session',{exact:true}).count(),0);
      await agenda.getByRole('button',{name:/^Today ·/}).click();
      const session=page.getByTestId(`calendar-session-${primary.id}`);
      await session.getByText('Steps and targets',{exact:true}).click();
      const preview=session.locator('.saved-workout-preview');
      await preview.waitFor({state:'visible'});
      assert.equal(await preview.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(8, 15, 19)','direct Calendar loads the workout card theme');
      await page.getByRole('button',{name:'Close day details',exact:true}).click();
      const day=agenda.getByRole('button',{name:/^Today ·/});await day.click();await page.getByText('Reported · strava',{exact:true}).waitFor();await page.getByText('Reported · whoop',{exact:true}).waitFor();for(const source of ['strava','whoop']){const record=page.getByTestId(`calendar-session-synthetic-${source}`);assert.match(await record.innerText(),/Reported record, not a prescription/);assert.doesNotMatch(await record.innerText(),/WARM-UP|MAIN SET|COOL-DOWN/);assert.equal(await record.getByRole('button',{name:'Move',exact:true}).count(),0);}assert.equal(await page.getByText('Synthetic second easy practice',{exact:true}).count()>0,true);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));await page.screenshot({path:`${dir}/calendar-overlap-${width}.png`});await page.getByRole('button',{name:'Close day details',exact:true}).click();results.push({width,calendarActiveCycleOnly:'pass',calendarCopyBundle:'pass',sourceRecordsPreserved:'pass',noInventedActivitySteps:'pass'});await context.close();
    }
    assert.deepEqual(unexpected, []); assert.deepEqual(errors, []);
  } finally { await browser.close(); writeFileSync(`${dir}/report.json`,JSON.stringify({results,errors,unexpected,geometry,scope:'API-mocked synthetic Chromium only; no production data or API writes, actual microphone or network provider acceptance; coach sends are intercepted synthetic fixtures'},null,2)); }
  console.log(`${results.length} EN/ES viewport journeys passed; no page errors or unexpected API writes (coach sends intercepted synthetically).`);
}
main().catch(error=>{console.error(error);process.exitCode=1});
