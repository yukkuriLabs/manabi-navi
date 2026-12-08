// マイページ: 申込状況・テストダウンロード・採点結果
import {
  db, isConfigured, requireLogin, esc, fmtDate, fmtDateTime, toast, SITE, openLightbox,
} from "./app.js";
import {
  collection, query, where, getDocs, doc, getDoc, updateDoc, addDoc, deleteDoc,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { compressImage, MAX_PHOTOS_PER_TEST } from "./photo.js";

const $ = (id) => document.getElementById(id);

let currentUser = null;

const STATUS = {
  pending: ["badge-pending", "承認待ち"],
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

/** テストのファイル一覧（Driveリンク） */
function fileListHtml(t) {
  if (!t) return "";
  const files =
    t.files && t.files.length
      ? t.files
      : t.fileUrl
        ? [{ label: "テストファイル", url: t.fileOriginal || t.fileUrl }]
        : [];
  if (!files.length) return "";
  return `
    <ul class="file-list">
      ${files
        .map(
          (f) =>
            `<li><a href="${esc(f.url)}" target="_blank" rel="noopener">📄 ${esc(f.label)}</a></li>`
        )
        .join("")}
    </ul>`;
}

/** Driveのリンクを画像表示用URLに変換 */
function driveImageUrl(url) {
  const s = String(url || "");
  const m = s.match(/\/d\/([-\w]{20,})/) || s.match(/[?&]id=([-\w]{20,})/);
  return m ? `https://lh3.googleusercontent.com/d/${m[1]}` : s;
}

/** 模範解答のモーダル（採点完了後のみ閲覧可能） */
function showAnswer(testTitle, text, imageUrl) {
  let modal = document.getElementById("answer-modal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "answer-modal";
    modal.className = "modal";
    modal.innerHTML = `
      <div class="modal-card">
        <div class="row" style="justify-content:space-between">
          <h3 id="answer-modal-title" style="margin:0;font-size:17px"></h3>
          <button type="button" class="btn btn-sm btn-outline" id="answer-modal-close">閉じる</button>
        </div>
        <div id="answer-modal-body" style="margin-top:12px"></div>
      </div>`;
    document.body.appendChild(modal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal || e.target.closest("#answer-modal-close")) {
        modal.classList.remove("show");
      }
    });
  }

  document.getElementById("answer-modal-title").textContent = `答え: ${testTitle || ""}`;
  document.getElementById("answer-modal-body").innerHTML = `
    ${
      text
        ? `<p class="desc">${esc(text)}</p>`
        : `<p class="muted">模範解答（テキスト）は登録されていません。</p>`
    }
    ${
      imageUrl
        ? `<p><a class="btn btn-outline" href="${esc(imageUrl)}" target="_blank" rel="noopener">解答画像をタブで開く</a></p>
           <img class="answer-img" src="${esc(driveImageUrl(imageUrl))}" alt="模範解答"
                onerror="this.style.display='none'">`
        : ""
    }`;
  modal.classList.add("show");
}

/** 解答写真の提出フォーム（承認済みのテストに表示） */
function submitBox(app, test, submissions) {
  const photos = submissions.filter((s) => s.testId === app.testId);
  const thumbs = photos
    .map(
      (p, i) => `
      <span class="thumb-wrap">
        <img class="thumb" src="${p.image}" alt="解答写真${i + 1}" data-view>
        <button type="button" class="thumb-del" data-unsub="${esc(p.id)}" title="取り消す">×</button>
      </span>`
    )
    .join("");

  const methodShown = app.downloadStatus === "downloaded";
  return `
    <div class="submit-box">
      <strong>📝 解答写真の提出</strong>
      <p class="rule-note">📷 ${esc(SITE.photoRule)}</p>
      ${
        photos.length
          ? `<div class="thumbs">${thumbs}</div>
             <p class="hint">提出済み ${photos.length}/${MAX_PHOTOS_PER_TEST}枚（×で取り消し・タップで拡大）</p>`
          : `<p class="hint">写真を選んで「写真を提出する」を押してください（最大${MAX_PHOTOS_PER_TEST}枚）。</p>`
      }
      ${
        photos.length < MAX_PHOTOS_PER_TEST
          ? `
        <div class="row" style="margin-top:8px">
          <input type="file" accept="image/*" multiple data-photo-input="${esc(app.id)}">
        </div>
        <div class="row" style="margin-top:8px">
          <button class="btn btn-primary btn-sm" type="button" data-submit-photo="${esc(app.id)}" disabled>写真を提出する</button>
          <span class="hint" data-photo-status="${esc(app.id)}"></span>
        </div>`
          : ""
      }
      ${
        !methodShown && test && test.answerMethod
          ? `<p class="hint" style="margin-top:8px"><strong>解答の提出方法:</strong> ${esc(test.answerMethod)}</p>`
          : ""
      }
    </div>`;
}

function renderApps(apps, testMap, submissions) {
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
        const hasFiles = !!(t && ((t.files && t.files.length) || t.fileUrl));
        if (!hasFiles) {
          action = `<div class="alert alert-warn">承認済みです。問題用紙・解答用紙の公開を管理者が準備中です。</div>`;
        } else if (a.downloadStatus === "downloaded") {
          const method = t && t.answerMethod
            ? esc(t.answerMethod)
            : "管理者から指定された方法に従ってください。";
          action = `
            <div class="alert alert-success">問題用紙・解答用紙を表示できます（1回限り）。</div>
            ${fileListHtml(t)}
            <p style="margin:10px 0 0"><strong>解答の提出方法:</strong> ${method}</p>`;
        } else {
          action = `
            <button class="btn btn-primary" data-dl="${esc(a.id)}" type="button">問題用紙・解答用紙を見る（1回のみ）</button>
            <p class="hint" style="margin:8px 0 0">最初の1回でファイル一覧が表示されます。</p>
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
          ${a.status === "approved" ? submitBox(a, t, submissions) : ""}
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
          <td>${
            typeof s.score === "number" && s.testId
              ? `<button class="btn btn-sm btn-outline" data-answer="${esc(s.testId)}" type="button">答えを見る</button>`
              : "—"
          }</td>
          <td>${esc(s.comment || "—")}</td>
          <td>${fmtDateTime(s.gradedAt)}</td>
        </tr>`;
    })
    .join("");

  box.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr><th>テスト</th><th>得点</th><th>答え</th><th>コメント</th><th>採点日</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

async function doDownload(app, test) {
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
    btn.textContent = "処理中…";
  }

  try {
    // 最初の1回でファイル一覧の表示を解放する
    await updateDoc(doc(db, "applications", app.id), {
      downloadStatus: "downloaded",
      downloadedAt: serverTimestamp(),
    });
    toast("問題用紙・解答用紙を表示します");
    setTimeout(() => location.reload(), 600);
  } catch (err) {
    console.error(err);
    fail("処理に失敗しました。時間をおいて再度試すか、管理者にお問い合わせください。");
  }
}

/** 選択した写真を圧縮してFirestoreに保存 */
async function uploadPhotos(appId, apps, submissions) {
  const app = apps.find((a) => a.id === appId);
  if (!app || !currentUser) return;

  const input = document.querySelector(`[data-photo-input="${appId}"]`);
  const btn = document.querySelector(`[data-submit-photo="${appId}"]`);
  const status = document.querySelector(`[data-photo-status="${appId}"]`);
  const files = input ? Array.from(input.files || []) : [];

  if (!files.length) {
    toast("写真を選択してください");
    return;
  }

  const existing = submissions.filter((s) => s.testId === app.testId).length;
  if (existing + files.length > MAX_PHOTOS_PER_TEST) {
    toast(`提出できる写真は最大${MAX_PHOTOS_PER_TEST}枚です`);
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.textContent = "処理中…";
  }

  try {
    for (let i = 0; i < files.length; i++) {
      if (status) status.textContent = `写真を送信しています… (${i + 1}/${files.length})`;
      const { dataUrl, width, height } = await compressImage(files[i]);
      await addDoc(collection(db, "submissions"), {
        testId: app.testId,
        uid: currentUser.uid,
        applicationId: appId,
        image: dataUrl,
        width,
        height,
        createdAt: serverTimestamp(),
      });
    }
    toast("写真を提出しました");
    setTimeout(() => location.reload(), 700);
  } catch (err) {
    console.error(err);
    toast("提出に失敗しました: " + (err.message || err));
    if (btn) {
      btn.disabled = false;
      btn.textContent = "写真を提出する";
    }
    if (status) status.textContent = "";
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
  currentUser = user;

  $("user-email").textContent = `ログイン中: ${user.email}`;

  const [appSnap, scoreSnap, subSnap] = await Promise.all([
    getDocs(query(collection(db, "applications"), where("uid", "==", user.uid))),
    getDocs(query(collection(db, "scores"), where("uid", "==", user.uid))),
    getDocs(query(collection(db, "submissions"), where("uid", "==", user.uid))),
  ]);

  const apps = appSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const scores = scoreSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const submissions = subSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

  const testMap = {};
  await Promise.all(
    [
      ...new Set([
        ...apps.map((a) => a.testId),
        ...scores.map((s) => s.testId),
        ...submissions.map((s) => s.testId),
      ]),
    ].map((id) => loadTest(id, testMap))
  );

  renderApps(apps, testMap, submissions);
  renderScores(scores, testMap);

  const list = $("app-list");

  list.addEventListener("click", async (e) => {
    // 写真の拡大表示
    const view = e.target.closest("[data-view]");
    if (view) {
      openLightbox(view.src);
      return;
    }

    // 提出写真の取り消し
    const unsub = e.target.closest("[data-unsub]");
    if (unsub) {
      if (!confirm("この写真を取り消しますか？")) return;
      try {
        await deleteDoc(doc(db, "submissions", unsub.dataset.unsub));
        toast("取り消しました");
        location.reload();
      } catch (err) {
        console.error(err);
        toast("取り消しに失敗しました");
      }
      return;
    }

    // 写真の提出
    const submit = e.target.closest("[data-submit-photo]");
    if (submit) {
      await uploadPhotos(submit.dataset.submitPhoto, apps, submissions);
      return;
    }

    // テストのダウンロード
    const dl = e.target.closest("[data-dl]");
    if (dl) {
      const app = apps.find((a) => a.id === dl.dataset.dl);
      if (app && testMap[app.testId]) doDownload(app, testMap[app.testId]);
    }
  });

  list.addEventListener("change", (e) => {
    const input = e.target.closest("[data-photo-input]");
    if (!input) return;
    const appId = input.dataset.photoInput;
    const btn = list.querySelector(`[data-submit-photo="${appId}"]`);
    const status = list.querySelector(`[data-photo-status="${appId}"]`);
    const app = apps.find((a) => a.id === appId);
    const count = submissions.filter((s) => s.testId === (app ? app.testId : "")).length;
    const files = input.files ? input.files.length : 0;
    if (btn) btn.disabled = files === 0;
    if (status) {
      status.textContent = files
        ? `${files}枚選択中（提出済み ${count}/${MAX_PHOTOS_PER_TEST}枚）`
        : "";
    }
  });
  // 採点結果の「答えを見る」（採点完了後のみ公開）
  $("score-list").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-answer]");
    if (!btn) return;
    const testId = btn.dataset.answer;
    btn.disabled = true;
    try {
      const snap = await getDoc(doc(db, "answers", testId));
      if (!snap.exists()) {
        toast("このテストの模範解答はまだ公開されていません");
        return;
      }
      const data = snap.data();
      const score = scores.find((s) => s.testId === testId);
      const title =
        (score && score.testTitle) || (testMap[testId] ? testMap[testId].title : "");
      showAnswer(title, data.text || "", data.image || "");
    } catch (err) {
      console.error(err);
      toast("答えを取得できませんでした（採点完了後に公開されます）");
    } finally {
      btn.disabled = false;
    }
  });
}

main();
