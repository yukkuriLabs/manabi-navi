// トップページ: 公開中のテスト一覧
import { db, isConfigured, esc } from "./app.js";
import { collection, query, where, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const list = document.getElementById("test-list");

function empty(message) {
  list.innerHTML = `<div class="empty" style="grid-column:1/-1">${message}</div>`;
}

function card(t) {
  const deadline = t.deadline
    ? `提出期限: ${esc(String(t.deadline).replace(/-/g, "/"))}`
    : "提出期限: 指定なし";
  const raw = String(t.description || "");
  const desc = raw ? esc(raw.slice(0, 90)) + (raw.length > 90 ? "…" : "") : "説明はありません。";
  return `
    <article class="card test-card">
      <div class="test-meta">
        <span class="badge badge-subject">${esc(t.subject || "テスト")}</span>
        <span>${deadline}</span>
      </div>
      <h3>${esc(t.title || "無題")}</h3>
      <p>${desc}</p>
      <div class="test-card-bottom">
        <span class="price">受験料: 無料（申込制）</span>
        <a class="btn btn-primary" href="test.html?testId=${encodeURIComponent(t.id)}">詳細・申込</a>
      </div>
    </article>`;
}

if (!isConfigured) {
  empty("Firebaseが未設定のため、テストを読み込めません。READMEのセットアップ手順をご確認ください。");
} else {
  const q = query(collection(db, "tests"), where("status", "==", "published"));
  onSnapshot(
    q,
    (snap) => {
      const tests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      tests.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      list.innerHTML = tests.length
        ? tests.map(card).join("")
        : `<div class="empty" style="grid-column:1/-1">現在公開中のテストはありません。</div>`;
    },
    (err) => {
      console.error(err);
      empty("テストの読み込みに失敗しました。時間をおいて再度お試しください。");
    }
  );
}
