import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import { getAuth, setPersistence, inMemoryPersistence, signInWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import { firebaseConfig } from './firebase-config.js';
const auth = getAuth(initializeApp(firebaseConfig, 'rilva-account-deletion'));
const ready = setPersistence(auth, inMemoryPersistence);
const form = document.getElementById('deletion-form'), status = document.getElementById('status'), button = document.getElementById('submit'), reset = document.getElementById('reset');
let busy = false;
form.addEventListener('submit', async event => {
  event.preventDefault(); if (busy || !form.reportValidity()) return;
  busy = true; button.disabled = true; reset.disabled = true; status.textContent = 'Confirming your account…';
  try {
    await ready;
    const credential = await signInWithEmailAndPassword(auth, document.getElementById('email').value.trim(), document.getElementById('password').value);
    const token = await credential.user.getIdToken(true);
    const response = await fetch('https://rilva.date/.netlify/functions/rilva-api', { method:'POST', headers:{'content-type':'application/json',authorization:`Bearer ${token}`}, body:JSON.stringify({ action:'requestAccountDeletion',data:{confirmation:document.getElementById('confirmation').value} }), signal:AbortSignal.timeout(20000) });
    const result = await response.json();
    if (!response.ok || !result.data?.accepted) throw new Error(result.error?.message || 'Deletion could not be requested. Try again.');
    form.hidden = true; reset.hidden = true; status.textContent = 'Deletion requested. Your account is hidden and background cleanup is queued. You can close this page.';
  } catch (error) {
    status.textContent = error.code?.startsWith('auth/') ? 'Could not confirm this account. Check your email/password or use password reset.' : ['TimeoutError','AbortError'].includes(error.name) ? 'The request timed out. It may have been accepted; try again, or contact support if sign-in is now disabled.' : error.message || 'Could not connect. Try again.';
  } finally { document.getElementById('password').value = ''; await signOut(auth).catch(()=>{}); busy=false;button.disabled=false;reset.disabled=false; }
});
reset.addEventListener('click', async () => {
  if (busy) return; busy=true;reset.disabled=true;
  try { await ready; await sendPasswordResetEmail(auth,document.getElementById('email').value.trim()); status.textContent='If that account can receive reset emails, check its inbox.'; }
  catch { status.textContent='Could not send a reset request. Check the email address and try later.'; }
  finally { busy=false;reset.disabled=false; }
});
