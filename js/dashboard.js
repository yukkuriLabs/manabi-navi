// マイページ: 申込状況・テストダウンロード・採点結果
import {
  db, isConfigured, requireLogin, esc, fmtDate, fmtDateTime, toast, SITE,
} from "./app.js";
import {
  collection, query, where, getDocs, doc, getDoc, updateDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

const STATUS = {
  pending: ["badge-pending", "審査中"],
  approved: ["badge-approved", "承認済み"],
  rejected: ["badge-rejected", "見送り"],
};

function statusBadge(status) {
  const [cls, label] = STATUS[status] || ["badge-draft", status || "—"];
  return `<span class="badge ${cls}">${label}</span>`;
}

async function loadTest(testId, cache) {
  if (cache[testId] !== undefined) return cache[testId];
  try {
    const snap = await getDoc(doc(db, "tests", testId));
    cache[testId] = snap.exists() ? { id: snap.id, ...snap.data() } : null;
  } catch {
    cache[testId] = null;
  }
  return cache[testId];
}

function renderApps(apps, testMap) {
  const list = $("app-list");
  if (!apps.length) {
    list.innerHTML = `<div class="empty">申込中のテストはありません。<a href="index.html#tests">公開中のテストを見る</a></div>`;
    return;
  }

  apps.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

  list.innerHTML = apps
    .map((a) => {
      const t = testMap[a.testId];
      const title = t ? t.title : "（テスト情報が取得できません）";
      const subject = t && t.subject ? t.subject : "";
      const deadline = t && t.deadline ? String(t.deadline).replace(/-/g, "/") : "指定なし";

      let action = "";
      if (a.status === "pending") {
        action = `<p class="muted" style="margin:0">管理者の承認をお待ちください。</p>`;
      } else if (a.status === "rejected") {
        action = `<div class="alert alert-error">この申込は見送りとなりました。ご不明な点は
          <a href="mailto:${esc(SITE.contactEmail)}">${esc(SITE.contactEmail)}</a> までお問い合わせください。</div>`;
      } else if (a.status === "approved") {
        if (a.downloadStatus === "downloaded") {
          const method = t && t.answerMethod
            ? esc(t.answerMethod)
            : "管理者から指定された方法に従ってください。";
          action = `
            <div class="alert alert-success">ダウンロード済みです（1回限り）。</div>
            <p style="margin:10px 0 0"><strong>解答の提出方法:</strong> ${method}</p>`;
        } else if (!t || !t.fileUrl) {
          action = `<div class="alert alert-warn">承認済みです。テストファイルの公開を管理者が準備中です。</div>`;
        } else {
          action = `
            <button class="btn btn-primary" data-dl="${esc(a.id)}" type="button">テストをダウンロード（1回のみ）</button>
            <p class="hint" style="margin:8px 0 0">ダウンロードは1回だけ可能です。ファイルは大切に保管してください。</p>
            <div id="dl-error-${esc(a.id)}" class="alert alert-error hidden" style="margin-top:10px"></div>`;
        }
      }

      return `
        <div class="card">
          <div class="row" style="justify-content:space-between">
            <div>
              <h3 style="margin:0 0 4px;font-size:17px">${esc(title)}</h3>
              <div class="test-meta">
                ${subject ? `<span class="badge badge-subject">${esc(subject)}</span>` : ""}
                <span>提出期限: ${esc(deadline)}</span>
                <span>申込日: ${fmtDate(a.createdAt)}</span>
              </div>
            </div>
            ${statusBadge(a.status)}
          </div>
          <div style="margin-top:14px">${action}</div>
        </div>`;
    })
    .join("");
}

function renderScores(scores, testMap) {
  const box = $("score-list");
  if (!scores.length) {
    box.innerHTML = `<div class="empty">まだ採点結果はありません。採点が完了するとここに表示されます。</div>`;
    return;
  }

  scores.sort((a, b) => (b.gradedAt?.seconds || 0) - (a.gradedAt?.seconds || 0));

  const rows = scores
    .map((s) => {
      const t = testMap[s.testId];
      const title = s.testTitle || (t ? t.title : "（テスト名なし）");
      const subject = s.subject || (t ? t.subject : "");
      const score =
        typeof s.score === "number"
          ? `<span class="score-big">${s.score}</span>${s.maxScore ? ` / ${s.maxScore}点` : "点"}`
          : "—";
      return `
        <tr>
          <td>${esc(title)}${subject ? `<br><span class="badge badge-subject">${esc(subject)}</span>` : ""}</td>
          <td>${score}</td>
          <td>${esc(s.comment || "—")}</td>
          <td>${fmtDateTime(s.gradedAt)}</td>
        </tr>`;
    })
    .join("");

  box.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>テスト</th><th>得点</th><th>コメント</th><th>採点日</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function doDownload(app, test, apps, testMap) {
  const btn = document.querySelector(`[data-dl="${app.id}"]`);
  const errBox = document.getElementById(`dl-error-${app.id}`);
  const fail = (message) => {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "テストをダウンロード（1回のみ）";
    }
    if (errBox) {
      errBox.textContent = message;
      errBox.classList.remove("hidden");
    }
  };

  if (btn) {
    btn.disabled = true;
    btn.textContent = "準備中…";
  }

  try {
    const resp = await fetch(test.fileUrl);
    if (!resp.ok) throw new Error("HTTP " + resp.status);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = test.fileName || "test.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);

    await updateDoc(doc(db, "applications", app.id), {
      downloadStatus: "downloaded",
      downloadedAt: serverTimestamp(),
    });
    toast("ダウンロードを開始しました");
    setTimeout(() => location.reload(), 800);
  } catch (err) {
    console.error(err);
    fail("ダウンロードに失敗しました。時間をおいて再度試すか、管理者にお問い合わせください。");
  }
}

async function main() {
  if (!isConfigured) {
    $("app-list").innerHTML = `<div class="empty">Firebaseが未設定のため、読み込めません。READMEのセットアップ手順をご確認ください。</div>`;
    $("score-list").innerHTML = "";
    return;
  }

  let user;
  try {
    user = await requireLogin();
  } catch {
    return; // リダイレクト中
  }

  $("user-email").textContent = `ログイン中: ${user.email}`;

  const [appSnap, scoreSnap] = await Promise.all([
    getDocs(query(collection(db, "applications"), where("uid", "==", user.uid))),
    getDocs(query(collection(db, "scores"), where("uid", "==", user.uid))),
  ]);

  const apps = appSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const scores = scoreSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const testMap = {};
  await Promise.all(
    [...new Set([...apps.map((a) => a.testId), ...scores.map((s) => s.testId)])].map((id) =>
      loadTest(id, testMap)
    )
  );

  renderApps(apps, testMap);
  renderScores(scores, testMap);

  $("app-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dl]");
    if (!btn) return;
    const app = apps.find((a) => a.id === btn.dataset.dl);
    if (app && testMap[app.testId]) doDownload(app, testMap[app.testId], apps, testMap);
  });
}

main();
