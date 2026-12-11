(function () {
  'use strict';

  const HR_MAIL_API = 'https://api.github.com/repos/kuspia/refer/actions/variables/HR_MAIL';
  const REPOSITORY_API = 'https://api.github.com/repos/kuspia/refer';
  const REFERRER_NAME = 'Kushagra Shukla';
  const GITHUB_TOKEN_KEY = 'kushagraReferralContentsToken';
  const COUNTER_API = 'https://api.github.com/repos/kuspia/refer/contents/data/counter.json';
  const COUNTER_PUBLIC_URL = 'https://raw.githubusercontent.com/kuspia/refer/main/data/counter.json';
  const OFFICIAL_JOBS_API = 'https://kushagra-referral-jobs.kuspia-referral.workers.dev/jobs';
  const loadingState = document.querySelector('#loading-state');
  const errorState = document.querySelector('#error-state');
  const restrictedState = document.querySelector('#restricted-state');
  const mailReview = document.querySelector('#mail-review');
  const composeLink = document.querySelector('#open-gmail');
  const mailHeading = document.querySelector('#mail-heading');
  const recipientWarning = document.querySelector('#recipient-warning');
  let authorizedGithubToken = '';

  async function loadReferralCount() {
    try {
      const response = await fetch(`${COUNTER_PUBLIC_URL}?fresh=${Date.now()}`, { cache: 'no-store' });
      if (!response.ok) return;
      const counter = await response.json();
      if (!Number.isSafeInteger(counter.count) || counter.count < 0) return;
      document.querySelector('#referral-count').textContent = counter.count.toLocaleString();
      document.querySelector('#referral-counter').classList.remove('hidden');
    } catch {
      // Counter visibility must never block opening a referral.
    }
  }

  function githubHeaders(githubToken, withBody = false) {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${githubToken}`,
      ...(withBody ? { 'Content-Type': 'application/json' } : {}),
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  function decodeBase64(value) {
    return new TextDecoder().decode(Uint8Array.from(atob(value.replace(/\s/g, '')), (character) => character.charCodeAt(0)));
  }

  function encodeBase64(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  }

  async function recordReferral(githubToken, attempt = 0) {
    const readResponse = await fetch(`${COUNTER_API}?ref=main&fresh=${Date.now()}`, {
      headers: githubHeaders(githubToken),
      cache: 'no-store',
      keepalive: true
    });
    if (!readResponse.ok) throw new Error(`GitHub counter read returned ${readResponse.status}.`);
    const file = await readResponse.json();
    const counter = JSON.parse(decodeBase64(file.content));
    if (!Number.isSafeInteger(counter.count) || counter.count < 0 || typeof file.sha !== 'string') {
      throw new Error('The counter file has an invalid format.');
    }
    const nextCounter = `${JSON.stringify({ count: counter.count + 1, updatedAt: new Date().toISOString() }, null, 2)}\n`;
    const writeResponse = await fetch(COUNTER_API, {
      method: 'PUT',
      headers: githubHeaders(githubToken, true),
      body: JSON.stringify({
        message: 'Increment referral counter',
        content: encodeBase64(nextCounter),
        sha: file.sha,
        branch: 'main'
      }),
      keepalive: true
    });
    if (writeResponse.ok) return;
    if ((writeResponse.status === 409 || writeResponse.status === 422) && attempt === 0) {
      return recordReferral(githubToken, 1);
    }
    throw new Error(`GitHub counter update returned ${writeResponse.status}.`);
  }

  function fromWire(wire) {
    if (!Array.isArray(wire) || wire.length !== 13) throw new Error('The referral data has an unsupported format.');
    return {
      v: wire[0], createdAt: wire[1],
      job: { id: wire[2], title: wire[3], description: wire[4] },
      candidate: {
        name: wire[5], email: wire[6], resumeUrl: wire[7], currentSalary: wire[8],
        expectedSalary: wire[9], writeUp: wire[10], communication: wire[11], problemSolving: wire[12]
      }
    };
  }

  function isValidPayload(payload) {
    return payload?.v === 1 &&
      /^\d{1,19}$/.test(payload.job?.id) &&
      typeof payload.job?.title === 'string' && payload.job.title.length <= 100 &&
      typeof payload.job?.description === 'string' && payload.job.description.length <= 200 &&
      typeof payload.candidate?.name === 'string' && payload.candidate.name.length <= 100 &&
      typeof payload.candidate?.email === 'string' && payload.candidate.email.length <= 254 &&
      /^https?:\/\//i.test(payload.candidate?.resumeUrl) && payload.candidate.resumeUrl.length <= 500 &&
      typeof payload.candidate?.writeUp === 'string' && payload.candidate.writeUp.length >= 350 && payload.candidate.writeUp.length <= 1500 &&
      [1, 2, 3, 4, 5].includes(payload.candidate?.communication) &&
      [1, 2, 3, 4, 5].includes(payload.candidate?.problemSolving);
  }

  function buildEmail(payload) {
    const subject = `Referral | Job ID ${payload.job.id} | ${payload.job.title}`;
    const body = [
      'Hi Team,',
      '',
      payload.candidate.writeUp,
      '',
      'PROFICIENCY (SELF-RATED BY CANDIDATE)',
      `Communication: ${payload.candidate.communication}/5`,
      `Problem solving: ${payload.candidate.problemSolving}/5`,
      '',
      `Résumé: ${payload.candidate.resumeUrl}`,
      `Current fixed base salary: ${payload.candidate.currentSalary}`,
      `Expected fixed base salary: ${payload.candidate.expectedSalary}`,
      '',
      'Regards,',
      REFERRER_NAME,
      'smallcase'
    ].join('\n');
    return { subject, body };
  }

  function text(elementId, value) {
    document.getElementById(elementId).textContent = value;
  }

  async function fetchHrMail(githubToken) {
    const response = await fetch(HR_MAIL_API, { headers: githubHeaders(githubToken), cache: 'no-store' });
    if (!response.ok) throw new Error(response.status === 403 || response.status === 404
      ? 'Your saved GitHub token cannot read HR_MAIL. Add Variables: Read access for kuspia/refer to the token.'
      : `GitHub returned ${response.status} while loading HR_MAIL.`);
    const addresses = String((await response.json()).value || '').split(',').map((address) => address.trim()).filter(Boolean);
    if (addresses.length === 0) throw new Error('HR_MAIL is empty.');
    return addresses;
  }

  function render(payload, addresses) {
    const email = buildEmail(payload);
    const toList = document.getElementById('preview-to');
    toList.innerHTML = '';
    addresses.forEach((address) => {
      const label = document.createElement('label');
      label.className = 'recipient-option';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = address;
      box.checked = false;
      label.append(box, document.createTextNode(` ${address}`));
      toList.append(label);
    });
    text('preview-subject', email.subject);
    text('preview-body', email.body);
    document.title = 'Referral ready · Open in Gmail';
    const isAndroid = /Android/i.test(navigator.userAgent);
    const selected = () => [...toList.querySelectorAll('input:checked')].map((box) => box.value).join(',');
    const gmailUrl = () => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(selected())}&su=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
    const mailtoUrl = () => `mailto:${selected()}?subject=${encodeURIComponent(email.subject)}&body=${encodeURIComponent(email.body)}`;
    const refreshLink = () => {
      composeLink.href = isAndroid ? mailtoUrl() : gmailUrl();
      composeLink.classList.toggle('is-busy', !selected());
    };
    toList.addEventListener('change', refreshLink);
    refreshLink();
    composeLink.innerHTML = isAndroid
      ? 'Open in Android email app <span aria-hidden="true">↗</span>'
      : 'Open in Gmail <span aria-hidden="true">↗</span>';
    if (isAndroid) {
      composeLink.removeAttribute('target');
      composeLink.removeAttribute('rel');
      composeLink.addEventListener('click', async (event) => {
        event.preventDefault();
        if (!selected()) return;
        composeLink.classList.add('is-busy');
        composeLink.textContent = 'Updating counter…';
        try {
          await recordReferral(authorizedGithubToken);
        } catch (error) {
          console.warn('Referral counter update failed:', error.message);
        } finally {
          composeLink.classList.remove('is-busy');
          composeLink.innerHTML = 'Open in Android email app <span aria-hidden="true">↗</span>';
          window.location.assign(mailtoUrl());
        }
      });
    } else {
      composeLink.addEventListener('click', (event) => { if (!selected()) event.preventDefault(); });
      composeLink.target = '_blank';
      composeLink.rel = 'noopener noreferrer';
    }
    loadingState.classList.add('hidden');
    mailReview.classList.remove('hidden');
  }

  function showError(message) {
    loadingState.classList.add('hidden');
    mailReview.classList.add('hidden');
    text('error-message', message);
    errorState.classList.remove('hidden');
  }

  function showRestricted() {
    loadingState.classList.add('hidden');
    errorState.classList.add('hidden');
    mailReview.classList.add('hidden');
    restrictedState.classList.remove('hidden');
  }

  function getConfiguredDeviceToken() {
    return localStorage.getItem(GITHUB_TOKEN_KEY)?.trim() || '';
  }

  async function verifyOfficialRole(payload) {
    const jobsUrl = new URL(OFFICIAL_JOBS_API);
    jobsUrl.searchParams.set('fresh', Date.now());
    const response = await fetch(jobsUrl, { cache: 'no-store' });
    if (!response.ok) throw new Error('The official role list is unavailable. Reload this page before opening Gmail.');
    const data = await response.json();
    const matches = Array.isArray(data.jobs) && data.jobs.some((job) => String(job.id) === payload.job.id && job.title === payload.job.title);
    if (!matches) throw new Error('This Job ID and title do not match an active role in the official smallcase careers listing. Do not send this referral.');
  }

  async function tokenCanWrite(githubToken) {
    try {
      const response = await fetch(REPOSITORY_API, { headers: githubHeaders(githubToken), cache: 'no-store' });
      if (!response.ok) return false;
      const repository = await response.json();
      return repository?.permissions?.push === true;
    } catch {
      return false;
    }
  }

  async function init() {
    loadReferralCount();
    authorizedGithubToken = getConfiguredDeviceToken();
    if (!authorizedGithubToken || !await tokenCanWrite(authorizedGithubToken)) {
      showRestricted();
      return;
    }
    mailHeading.textContent = 'Open referral in Gmail.';
    recipientWarning.classList.remove('hidden');
    text('loading-title', 'Opening secure referral…');
    text('loading-copy', 'Decrypting and decompressing locally in your browser.');
    const token = window.location.hash.slice(1);
    if (!token) {
      showError('The encrypted part after # is missing. Ask the candidate to copy and share the complete link.');
      return;
    }
    try {
      const payload = fromWire(await window.ReferralCodec.unpack(token, authorizedGithubToken));
      if (!isValidPayload(payload)) throw new Error('The referral data does not pass validation. Please ask the candidate to generate a new link.');
      await verifyOfficialRole(payload);
      render(payload, await fetchHrMail(authorizedGithubToken));
    } catch (error) {
      showError(error.message || 'The secure link is incomplete or damaged.');
    }
  }

  init();
})();
