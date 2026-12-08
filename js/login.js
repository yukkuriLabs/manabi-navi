// ログインページ
import { auth, isConfigured, isAdminUser, toast } from "./app.js";
import {
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const $ = (id) => document.getElementById(id);

function showError(message) {
  if (!message) {
    $("login-error").classList.add("hidden");
    return;
  }
  $("login-error").textContent = message;
  $("login-error").classList.remove("hidden");
}

function authErrorMessage(err) {
  switch (err?.code) {
    case "auth/user-not-found":
    case "auth/wrong-password":
    case "auth/invalid-credential":
      return "メールアドレスまたはパスワードが正しくありません。";
    case "auth/too-many-requests":
      return "試行回数が多すぎます。時間をおいて再度お試しください。";
    case "auth/invalid-email":
      return "メールアドレスの形式が正しくありません。";
    default:
      return "ログインに失敗しました: " + (err?.message || err);
  }
}

function redirect(user) {
  const next = new URLSearchParams(location.search).get("next");
  if (next && /^[a-zA-Z0-9_\-]+\.html(\?.*)?$/.test(next)) {
    location.href = next;
  } else {
    location.href = isAdminUser(user) ? "admin.html" : "dashboard.html";
  }
}

if (!isConfigured) {
  showError("Firebaseが未設定のため、ログインできません。READMEのセットアップ手順をご確認ください。");
  $("login-btn").disabled = true;
}

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!isConfigured) return;
  showError(null);

  const email = $("l-email").value.trim();
  const password = $("l-password").value;
  const btn = $("login-btn");
  btn.disabled = true;
  btn.textContent = "ログイン中…";

  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    redirect(cred.user);
  } catch (err) {
    console.error(err);
    showError(authErrorMessage(err));
    btn.disabled = false;
    btn.textContent = "ログイン";
  }
});

$("reset-link").addEventListener("click", async (e) => {
  e.preventDefault();
  if (!isConfigured) return;
  showError(null);
  const email = $("l-email").value.trim();
  if (!email) {
    showError("パスワード再設定の宛先として、先にメールアドレスを入力してください。");
    return;
  }
  try {
    await sendPasswordResetEmail(auth, email);
    toast("再設定メールを送信しました。受信箱をご確認ください。");
  } catch (err) {
    console.error(err);
    showError(authErrorMessage(err));
  }
});
