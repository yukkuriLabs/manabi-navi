// 共通モジュール: Firebase初期化・認証・表示ユーティリティ
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-storage.js";
import { firebaseConfig } from "./firebase-config.js";
import { SITE } from "./site-config.js";

export { SITE };

// Firebase設定が貼り付いているか（YOUR_ で始まっていれば未設定）
export const isConfigured =
  typeof firebaseConfig.apiKey === "string" && !firebaseConfig.apiKey.startsWith("YOUR_");

let app = null;
let auth = null;
let db = null;
let storage = null;

if (isConfigured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  storage = getStorage(app);
}

export { app, auth, db, storage };

/** 管理者かどうか */
export function isAdminUser(user) {
  return !!user && !!user.email && user.email.toLowerCase() === SITE.adminEmail.toLowerCase();
}

/** 認証状態の監視（未設定の場合は null を渡して終了） */
export function watchAuth(callback) {
  if (!isConfigured) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

/** ログイン必須ページ用。未ログインならログインページへ移動 */
export function requireLogin() {
  return new Promise((resolve, reject) => {
    if (!isConfigured) {
      location.href = "login.html";
      reject(new Error("not-configured"));
      return;
    }
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      unsubscribe();
      if (!user) {
        const next = location.pathname.split("/").pop() + location.search;
        location.href = "login.html?next=" + encodeURIComponent(next);
        reject(new Error("no-user"));
      } else {
        resolve(user);
      }
    });
  });
}

/** 管理者必須ページ用。非管理者ならエラー("forbidden") */
export function requireAdmin() {
  return requireLogin().then((user) => {
    if (!isAdminUser(user)) throw new Error("forbidden");
    return user;
  });
}

/** HTMLエスケープ */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function toDate(value) {
  if (!value) return null;
  if (typeof value === "string") {
    return value.length <= 10 ? new Date(value + "T00:00:00") : new Date(value);
  }
  if (typeof value.toDate === "function") return value.toDate();
  if (value.seconds) return new Date(value.seconds * 1000);
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/** 日付表示（Firestore Timestamp / 文字列 / Date に対応） */
export function fmtDate(value) {
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleDateString("ja-JP", { year: "numeric", month: "numeric", day: "numeric" });
}

/** 日時表示 */
export function fmtDateTime(value) {
  const d = toDate(value);
  if (!d) return "—";
  return d.toLocaleString("ja-JP", {
    year: "numeric", month: "numeric", day: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

/** トースト通知 */
export function toast(message) {
  document.querySelectorAll(".toast").forEach((t) => t.remove());
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

/** 画像を拡大表示（画面クリックで閉じる） */
export function openLightbox(src) {
  let box = document.getElementById("lightbox");
  if (!box) {
    box = document.createElement("div");
    box.id = "lightbox";
    box.innerHTML = `<img alt="提出写真"><span>クリックして閉じる</span>`;
    box.addEventListener("click", () => box.classList.remove("show"));
    document.body.appendChild(box);
  }
  box.querySelector("img").src = src;
  box.classList.add("show");
}

/** ヘッダー（サイト名・連絡先・ログイン状態）の初期化 */
function initCommon() {
  document.querySelectorAll(".site-name").forEach((el) => {
    el.textContent = SITE.name;
  });
  document.querySelectorAll("[data-year]").forEach((el) => {
    el.textContent = String(new Date().getFullYear());
  });
  document.querySelectorAll("[data-contact-email]").forEach((el) => {
    el.textContent = SITE.contactEmail;
    if (el.tagName === "A") el.href = "mailto:" + SITE.contactEmail;
  });
  document.querySelectorAll("[data-mailto]").forEach((el) => {
    el.href = "mailto:" + SITE.contactEmail;
  });

  if (!isConfigured) {
    const banner = document.createElement("div");
    banner.className = "setup-banner";
    banner.innerHTML =
      "⚠️ Firebaseが未設定です。<code>js/firebase-config.js</code> に設定を貼り付けてください（README参照）。";
    document.body.prepend(banner);
  }

  const area = document.getElementById("auth-area");
  if (area && isConfigured) {
    watchAuth((user) => {
      if (!user) {
        area.innerHTML = `<a class="btn btn-outline" href="login.html">ログイン</a>`;
      } else if (isAdminUser(user)) {
        area.innerHTML = `
          <a class="btn btn-outline" href="dashboard.html">マイページ</a>
          <a class="btn btn-primary" href="admin.html">管理ページ</a>
          <button class="btn btn-ghost" id="logout-btn" type="button">ログアウト</button>`;
      } else {
        area.innerHTML = `
          <a class="btn btn-outline" href="dashboard.html">マイページ</a>
          <button class="btn btn-ghost" id="logout-btn" type="button">ログアウト</button>`;
      }
      const btn = document.getElementById("logout-btn");
      if (btn) {
        btn.addEventListener("click", async () => {
          await signOut(auth);
          location.href = "index.html";
        });
      }
    });
  } else if (area) {
    area.innerHTML = `<a class="btn btn-outline" href="login.html">ログイン</a>`;
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initCommon);
} else {
  initCommon();
}
