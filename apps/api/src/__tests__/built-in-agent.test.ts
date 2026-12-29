import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { answerFromPage, isProfileSave, splitSteps, understandTask } from '../agent/built-in-brain.js';
import { buildApp } from '../app.js';

test('the built-in agent understands plain requests about a site profile', () => {
  const kind = (m: string) => understandTask(m)?.kind ?? null;
  for (const m of [
    'Complete my profile on this site',
    'fill my profile on this site from my resume',
    'please fill up my naukri profile',
    'can you update my profile',
    'fill all my details here',
  ]) assert.equal(kind(m), 'profile_fill', m);
  assert.deepEqual(understandTask('Update my headline to React Developer and save it'), {
    kind: 'set_value', target: 'headline', value: 'React Developer', append: false, save: true, onSite: false,
  });
  assert.deepEqual(understandTask('add Figma, Canva to my key skills'), {
    kind: 'set_value', target: 'key skills', value: 'Figma, Canva', append: true, save: false, onSite: false,
  });
  assert.equal(kind('save'), 'save');
  assert.equal(kind('open my profile'), 'open_place');
  assert.equal(kind('How many percent is my profile complete?'), 'ask_page');
  // Older commands stay as they were.
  for (const m of [
    'Find React jobs in Pune and apply', 'fill this form', 'apply', 'save session', 'click Next', 'Open Frontend Developer',
    'search jobs related to my profile', 'fill this application with my profile details', 'scroll down', 'go back', "what's on this page",
  ]) assert.equal(kind(m), null, m);
  assert.deepEqual(splitSteps('Complete my profile, then find 3 React jobs and apply'), ['Complete my profile', 'find 3 React jobs and apply']);
  assert.deepEqual(splitSteps('Complete my profile and find React jobs'), ['Complete my profile', 'find React jobs']);
  assert.equal(splitSteps('Update my summary to I build apps, then I test them').length, 1);
});

test('answers come from the page, and Save on a profile is not sending an application', () => {
  const text = 'Welcome\nYour profile is 20% complete.\nNotice period\n30 days\nJobs for you';
  assert.deepEqual(answerFromPage('How many percent is my profile complete?', text), ['Your profile is 20% complete.']);
  assert.deepEqual(answerFromPage('What is my notice period?', text), ['Notice period: 30 days']);
  assert.deepEqual(answerFromPage('Who is the recruiter?', text), []);
  const button = (t: string) => ({ tag: 'button', type: 'submit', role: '', text: t, label: '' });
  const profile = { url: 'https://site.test/mnjuser/profile', heading: '' };
  assert.equal(isProfileSave(button('Save profile'), profile), true);
  assert.equal(isProfileSave(button('Submit application'), profile), false);
  assert.equal(isProfileSave(button('Save and send application'), profile), false);
  assert.equal(isProfileSave(button('Save'), { url: 'https://site.test/jobs/42/apply', heading: 'Your profile' }), false);
});

const layout = (body: string) =>
  `<!doctype html><title>JobSite</title><header><a href="/">JobSite</a> <a href="/profile">My profile</a></header><main>${body}</main>`;

const FORM = (v: Record<string, string>) => `<h1>Edit profile</h1><form method="post" action="/save">
<label>Resume headline <input name="headline" value="${v.headline ?? ''}"></label>
<label>Key skills <input name="skills" value="${v.skills ?? ''}"></label>
<label>Profile summary <textarea name="summary">${v.summary ?? ''}</textarea></label>
<label>Current city <input name="city" value="${v.city ?? ''}"></label>
<label>Mobile number <input name="mobile" value="${v.mobile ?? ''}"></label>
<label>Verification code <input name="code"></label>
<label><input type="checkbox" name="news"> Send me offers</label>
<button type="submit">Save profile</button></form>`;

// Like the big job sites: every part has its own pencil, opens in a window, and is saved alone.
const SECTIONS = `<h1>Test Person</h1>
<section><h2>Resume headline</h2><p id="t-headline"></p><span class="edit icon" onclick="show('headline')">editOneTheme</span></section>
<section><h2>Key skills</h2><p id="t-skills">React</p><button aria-label="Edit key skills" onclick="show('skills')">✎</button></section>
<section><h2>Education</h2><p>none yet</p><a href="#" onclick="show('education');return false">Add education</a></section>
<section><h2>Account</h2><button onclick="fetch('/deleted',{method:'POST'})">Delete profile</button></section>
<div id="win" role="dialog"></div>
<script>
const parts={
 headline:'<label>Resume headline <textarea name="headline"></textarea></label>',
 skills:'<p>React</p><input role="combobox" aria-label="Key skills" id="sk" oninput="suggest(this.value)"><ul class="suggestions" id="sug"></ul>',
 education:'<label>Education <select name="degree" required><option value="">Select</option><option>B.Tech</option><option>MBA</option></select></label><label>University <input name="uni" required></label><label>Course start date <input name="start" required></label>'};
let open='',chosen=['React'];
function show(p){open=p;win.innerHTML='<h3>'+p+'</h3>'+parts[p]+'<button onclick="win.innerHTML=\\'\\'">Cancel</button><button onclick="saveIt()">Save</button>';}
function suggest(v){sug.innerHTML='';if(/^typescript$/i.test(v))sug.innerHTML='<li role="option" onclick="chosen.push(\\'TypeScript\\');sk.value=\\'\\';sug.innerHTML=\\'\\'">TypeScript</li>';}
async function saveIt(){const d={part:open,skills:chosen.join(',')};win.querySelectorAll('[name]').forEach(e=>d[e.name]=e.value);
 await fetch('/save',{method:'POST',body:new URLSearchParams(d)});win.innerHTML='';document.getElementById('t-'+open).textContent=d[open]||d.skills;}
</script>`;

test('it fills, saves and answers on a job site without an AI key', async () => {
  const saves: Array<Record<string, string>> = [];
  let site: 'form' | 'sections' = 'form';
  let signedIn = true;
  let values: Record<string, string> = {};
  const forbidden: string[] = [];
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    if (req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.url === '/save') saves.push(Object.fromEntries(new URLSearchParams(body)));
        else forbidden.push(req.url!);
        res.end(layout('<h1>My page</h1><p>Your changes are saved.</p>'));
      });
      return;
    }
    if (req.url === '/login') return res.end(layout('<h1>Sign in</h1><form><input type="email" name="u"><input type="password" name="p"><button>Log in</button></form>'));
    if (req.url?.startsWith('/profile') && !signedIn) {
      res.writeHead(302, { location: '/login' });
      return res.end();
    }
    if (req.url === '/profile/edit') return res.end(layout(FORM(values)));
    if (req.url === '/profile') return res.end(layout(site === 'form' ? '<h1>Test Person</h1><a href="/profile/edit">Edit profile</a>' : SECTIONS));
    if (req.url === '/jobs/1/apply') return res.end(layout('<h1>Apply</h1><form method="post" action="/sent"><label>Full name <input name="n"></label><label>Email <input name="e"></label><button type="submit">Submit application</button></form>'));
    res.end(layout('<h1>Welcome Test</h1><p>Your profile is 20% complete.</p><a href="/profile">Complete profile</a>'));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ap-built-in-'));
  const { app, store, agent } = await buildApp({ logger: false, dataDir });
  try {
    const { user } = await store.signUp('someone@example.com', 'Practice-1234');
    assert.ok(user);
    await store.upsertProfile(user, {
      fullName: 'Test Person', email: 'someone@example.com', phone: '9000000000', location: 'Pune', country: 'India',
      headline: 'Frontend Developer', skills: ['React', 'TypeScript'], summary: 'I build React apps.', highestDegree: 'B.Tech', university: 'Pune University',
    });
    const say = async (message: string, from?: string) => {
      if (from) await agent.navigate(user, 'naukri', base + from);
      const snap = await agent.handleChat(user, 'naukri', message);
      const at = snap.messages.map((m) => m.role === 'user').lastIndexOf(true);
      return { snap, text: snap.messages.slice(at + 1).map((m) => m.text).join('\n') };
    };

    // 1. One form: shows the changes, saves only after yes, and leaves another value alone.
    values = { city: 'Nagpur' };
    const shown = await say('Complete my profile on this site', '/');
    assert.match(shown.text, /Resume headline: empty → "Frontend Developer"/);
    assert.match(shown.text, /Key skills: empty → "React, TypeScript"/);
    assert.match(shown.text, /another value[\s\S]*Current city: "Nagpur" → "Pune"/);
    assert.equal(shown.snap.awaitingSave, true);
    assert.equal(saves.length, 0, 'nothing is saved before the yes');
    const pressed = await agent.continueAfterGate(user, 'naukri');
    assert.deepEqual(
      pressed.plan.map((p) => [p.title, p.status]).slice(-2),
      [['Compare your profile', 'done'], ['Save after your yes', 'paused']],
      'filling a profile is not shown as an application',
    );
    assert.equal(pressed.awaitingSave, true, 'an old "Done, continue" button is not a yes');
    assert.equal(saves.length, 0);
    const saved = await say('yes');
    assert.match(saved.text, /Saved: Resume headline, Key skills, Profile summary, Mobile number/);
    assert.deepEqual(saves.pop(), {
      headline: 'Frontend Developer', skills: 'React, TypeScript', summary: 'I build React apps.', city: 'Nagpur', mobile: '9000000000', code: '',
    });
    assert.equal(saved.snap.awaitingSave, false);

    // 2. "No" saves nothing.
    await say('fill my profile', '/profile/edit');
    assert.match((await say('no')).text, /saved nothing/);
    assert.equal(saves.length, 0);

    // 3. One value.
    const set = await say('Update my headline to React Developer and save it', '/profile/edit');
    assert.match(set.text, /"Resume headline" is now "React Developer" and it is saved/);
    assert.equal(saves.pop()?.headline, 'React Developer');
    assert.match((await say('type 123456 in the verification code box', '/profile/edit')).text, /type this one yourself/);
    assert.equal(saves.length, 0);

    // 4. Questions, and never silence.
    assert.match((await say('How many percent is my profile complete?', '/')).text, /20% complete/);
    assert.match((await say('blue banana')).text, /did not find one for your message/);

    // 5. Parts with pencils and windows. Education needs a date the profile does not have, so it is reported.
    site = 'sections';
    const parts = await say('Complete my profile', '/');
    assert.match(parts.text, /Resume headline: empty → "Frontend Developer"/);
    assert.match(parts.text, /Key skills: .*→ "TypeScript"/);
    assert.match(parts.text, /also needs these[\s\S]*Course start date/);
    assert.equal(saves.length, 0);
    const done = await say('yes');
    assert.match(done.text, /Saved: Resume headline\.[\s\S]*Saved: Key skills\./);
    assert.deepEqual(saves.map((s) => [s.part, s.headline ?? s.skills]), [['headline', 'Frontend Developer'], ['skills', 'React,TypeScript']]);
    saves.length = 0;

    // 6. A sign-in page pauses it; after the sign-in the same task goes on.
    signedIn = false;
    site = 'form';
    values = {};
    const gated = await say('Complete my profile', '/');
    assert.equal(gated.snap.pauseReason, 'login');
    signedIn = true;
    await agent.navigate(user, 'naukri', `${base}/`);
    const session = (agent as unknown as { sessions: Map<string, { pauseReason: string | null }> }).sessions.values().next().value!;
    session.pauseReason = 'login';
    const resumed = await agent.continueAfterGate(user, 'naukri');
    assert.equal(resumed.awaitingSave, true);
    assert.equal(saves.length, 0);

    // 7. A job application still stops before it is sent.
    const apply = await say('Fill this form', '/jobs/1/apply');
    assert.equal(apply.snap.pauseReason, 'review');
    assert.equal(apply.snap.awaitingSave, false);
    assert.deepEqual(forbidden, [], 'nothing was sent or deleted');
  } finally {
    await app.close();
    server.close();
    await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('everyday sentences are understood, and a question never starts an application', () => {
  for (const t of ['Can you fill my whole profile?', 'mera profile bhar do', 'edit my profile']) {
    assert.equal(understandTask(t)?.kind, 'profile_fill', t);
  }
  for (const t of ['how do I apply here?', 'where can I apply?', 'is this job remote?', 'should I apply?']) {
    assert.equal(understandTask(t)?.kind, 'ask_page', t);
  }
  assert.deepEqual(splitSteps('fill my profile & find jobs'), ['fill my profile', 'find jobs']);
  const add = understandTask('add Docker to skills');
  assert.ok(add?.kind === 'set_value' && add.append && add.value === 'Docker' && add.target === 'skills');
  assert.equal(understandTask('apply to all frontend jobs'), null);
  assert.equal(understandTask('find React jobs in Pune and apply'), null);
});
