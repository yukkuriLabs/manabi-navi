// 管理ページ: テスト作成・申込承認・採点アップロード
import {
  db, isConfigured, requireAdmin, esc, fmtDate, fmtDateTime, toast, openLightbox,
} from "./app.js";
import {
  collection, doc, addDoc, setDoc, updateDoc, deleteDoc, getDoc,
  query, where, getDocs, orderBy, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

let tests = [];
let applications = [];
let editingTestId = null;

const MAX_FILE_ROWS = 10;
let gradingReady = false;

const STATUS = {
  pending: ["badge-pending", "承認待ち"],
  approved: ["badge-approved", "承認済み"],
  rejected: ["badge-rejected", "見送り"],
};

function statusBadge(status) {
  const [cls, label] = STATUS[status] || ["badge-draft", status || "—"];
  return `<span class="badge ${cls}">${label}</span>`;
}

/** 提出写真のサムネイル（クリックで拡大） */
function photoThumbs(photos) {
  if (!photos || !photos.length) return `<span class="muted">—</span>`;
  return photos
    .map(
      (p) =>
        `<img class="thumb" style="width:44px;height:44px" src="${p.image}" alt="提出写真" data-view-img>`
    )
    .join(" ");
}

function showError(id, message) {
  const el = $(id);
  if (!message) {
    el.classList.add("hidden");
    return;
  }
  el.textContent = message;
  el.classList.remove("hidden");
}

/* ================= テスト管理 ================= */

async function loadTests() {
  const snap = await getDocs(query(collection(db, "tests"), orderBy("createdAt", "desc")));
  tests = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderTestList();
  fillGradingSelect();
}

function renderTestList() {
  const box = $("test-list");
  if (!tests.length) {
    box.innerHTML = `<div class="empty">まだテストがありません。上のフォームから作成してください。</div>`;
    return;
  }
  box.innerHTML = tests
    .map((t) => {
      const published = t.status === "published";
      return `
        <div class="card row" style="margin-bottom:10px;padding:14px 16px">
          <div style="flex:1;min-width:220px">
            <div class="row">
              <strong>${esc(t.title || "無題")}</strong>
              <span class="badge ${published ? "badge-published" : "badge-draft"}">${published ? "公開中" : "下書き"}</span>
            </div>
            <div class="muted">
              ${esc(t.subject || "—")} / 提出期限: ${t.deadline ? esc(String(t.deadline).replace(/-/g, "/")) : "指定なし"}
              / 最大 ${t.maxScore || "?"}点 / ファイル ${(t.files && t.files.length) || (t.fileUrl ? 1 : 0)}件
            </div>
          </div>
          <button class="btn btn-sm btn-outline" data-edit="${esc(t.id)}" type="button">編集</button>
          <button class="btn btn-sm btn-outline" data-toggle="${esc(t.id)}" type="button">${published ? "非公開にする" : "公開する"}</button>
          <button class="btn btn-sm btn-danger" data-del="${esc(t.id)}" type="button">削除</button>
        </div>`;
    })
    .join("");
}

/* ================= ファイル欄（最大10欄） ================= */

function addFileRow(label = "", url = "") {
  const rows = $("file-rows");
  if (rows.children.length >= MAX_FILE_ROWS) {
    toast(`ファイル欄は最大${MAX_FILE_ROWS}欄です`);
    return;
  }
  const row = document.createElement("div");
  row.className = "file-row";
  row.innerHTML = `
    <input class="file-label" maxlength="40" placeholder="例: 国語 問題用紙" value="${esc(label)}">
    <input class="file-url" type="url" inputmode="url" placeholder="https://drive.google.com/file/d/..." value="${esc(url)}">
    <button type="button" class="btn btn-sm btn-danger" data-del-row>削除</button>`;
  rows.appendChild(row);
  updateAddFileBtn();
}

function updateAddFileBtn() {
  $("add-file-row").disabled = $("file-rows").children.length >= MAX_FILE_ROWS;
}

function collectFiles() {
  const files = [];
  for (const row of $("file-rows").children) {
    const label = row.querySelector(".file-label").value.trim();
    const url = row.querySelector(".file-url").value.trim();
    if (!url) continue;
    if (!/^https?:\/\/\S+$/.test(url)) {
      throw new Error("ファイルリンクのURLの形式が正しくない欄があります。");
    }
    files.push({ label: label || "ファイル", url });
  }
  if (files.length > MAX_FILE_ROWS) {
    throw new Error(`ファイルは最大${MAX_FILE_ROWS}件です。`);
  }
  return files;
}

function resetTestForm() {
  editingTestId = null;
  $("test-form").reset();
  $("t-max").value = "100";
  $("t-publish").checked = true;
  $("file-rows").innerHTML = "";
  addFileRow();
  $("test-btn").textContent = "テストを作成";
  $("test-cancel-edit").classList.add("hidden");
}

async function saveAnswers(testId, text, image) {
  await setDoc(
    doc(db, "answers", testId),
    { text: text || "", image: image || "", updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/** テスト編集モード: フォームに既存データを読み込む */
async function startEdit(testId) {
  const t = tests.find((x) => x.id === testId);
  if (!t) return;

  editingTestId = testId;
  $("t-subject").value = t.subject || "";
  $("t-title").value = t.title || "";
  $("t-deadline").value = t.deadline || "";
  $("t-max").value = t.maxScore || 100;
  $("t-desc").value = t.description || "";
  $("t-method").value = t.answerMethod || "";
  $("t-publish").checked = t.status === "published";

  $("file-rows").innerHTML = "";
  const files =
    t.files && t.files.length
      ? t.files
      : t.fileUrl
        ? [{ label: "ファイル", url: t.fileOriginal || t.fileUrl }]
        : [];
  files.forEach((f) => addFileRow(f.label || "", f.url || ""));
  if (!files.length) addFileRow();

  $("t-answer-text").value = "";
  $("t-answer-img").value = "";
  try {
    const snap = await getDoc(doc(db, "answers", testId));
    if (snap.exists()) {
      $("t-answer-text").value = snap.data().text || "";
      $("t-answer-img").value = snap.data().image || "";
    }
  } catch (err) {
    console.error(err);
  }

  $("test-btn").textContent = "更新する";
  $("test-cancel-edit").classList.remove("hidden");
  $("tab-tests").scrollIntoView({ behavior: "smooth", block: "start" });
  $("t-title").focus({ preventScroll: true });
}

$("add-file-row").addEventListener("click", () => addFileRow());

$("file-rows").addEventListener("click", (e) => {
  if (e.target.closest("[data-del-row]")) {
    e.target.closest(".file-row").remove();
    updateAddFileBtn();
  }
});

$("test-cancel-edit").addEventListener("click", resetTestForm);

$("test-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("test-error", null);

  const title = $("t-title").value.trim();
  const subject = $("t-subject").value.trim();
  const description = $("t-desc").value.trim();
  const deadline = $("t-deadline").value;
  const maxScore = Number($("t-max").value) || null;
  const answerMethod = $("t-method").value.trim();
  const answerText = $("t-answer-text").value.trim();
  const answerImage = $("t-answer-img").value.trim();
  const published = $("t-publish").checked;

  if (!title || !subject || !description) {
    showError("test-error", "タイトル・科目・説明を入力してください。");
    return;
  }
  if (answerImage && !/^https?:\/\/\S+$/.test(answerImage)) {
    showError("test-error", "模範解答の画像URLの形式が正しくありません。");
    return;
  }

  let files;
  try {
    files = collectFiles();
  } catch (err) {
    showError("test-error", err.message);
    return;
  }

  const editing = !!editingTestId;
  const btn = $("test-btn");
  btn.disabled = true;
  btn.textContent = editing ? "更新中…" : "作成中…";

  try {
    const data = {
      title, subject, description,
      deadline: deadline || "",
      maxScore,
      answerMethod,
      files,
      status: published ? "published" : "draft",
      updatedAt: serverTimestamp(),
    };

    let testId;
    if (editing) {
      testId = editingTestId;
      await updateDoc(doc(db, "tests", testId), data);
    } else {
      const newRef = doc(collection(db, "tests"));
      await setDoc(newRef, { ...data, createdAt: serverTimestamp() });
      testId = newRef.id;
    }

    await saveAnswers(testId, answerText, answerImage);

    toast(editing ? "テストを更新しました" : published ? "テストを公開しました" : "テストを下書き保存しました");
    resetTestForm();
    await loadTests();
  } catch (err) {
    console.error(err);
    showError("test-error", (editing ? "更新" : "作成") + "に失敗しました: " + (err.message || err));
  } finally {
    btn.disabled = false;
    btn.textContent = editing ? "更新する" : "テストを作成";
  }
});

$("test-list").addEventListener("click", async (e) => {
  const editBtn = e.target.closest("[data-edit]");
  const toggleBtn = e.target.closest("[data-toggle]");
  const delBtn = e.target.closest("[data-del]");

  if (editBtn) {
    await startEdit(editBtn.dataset.edit);
    return;
  }

  if (toggleBtn) {
    const t = tests.find((x) => x.id === toggleBtn.dataset.toggle);
    if (!t) return;
    const next = t.status === "published" ? "draft" : "published";
    try {
      await updateDoc(doc(db, "tests", t.id), { status: next, updatedAt: serverTimestamp() });
      toast(next === "published" ? "公開しました" : "非公開にしました");
      await loadTests();
    } catch (err) {
      console.error(err);
      toast("更新に失敗しました");
    }
  }

  if (delBtn) {
    const t = tests.find((x) => x.id === delBtn.dataset.del);
    if (!t) return;
    if (!confirm(`「${t.title}」を削除しますか？\n申込・採点データは残ります。`)) return;
    try {
      await deleteDoc(doc(db, "tests", t.id));
      toast("削除しました");
      await loadTests();
    } catch (err) {
      console.error(err);
      toast("削除に失敗しました");
    }
  }
});

/* ================= 申込管理 ================= */

async function loadApplications() {
  const snap = await getDocs(query(collection(db, "applications"), orderBy("createdAt", "desc")));
  applications = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderApplications();
}

function testTitleOf(testId) {
  const t = tests.find((x) => x.id === testId);
  return t ? t.title : "（削除されたテスト）";
}

function renderApplications() {
  const filter = $("app-filter").value;
  const apps = filter ? applications.filter((a) => a.status === filter) : applications;
  $("app-count").textContent = `${apps.length}件`;

  const box = $("app-list");
  if (!apps.length) {
    box.innerHTML = `<div class="empty">該当する申込はありません。</div>`;
    return;
  }

  box.innerHTML = apps
    .map((a) => {
      const actions = [];
      if (a.status === "pending") {
        actions.push(`<button class="btn btn-sm btn-success" data-approve="${esc(a.id)}" type="button">承認</button>`);
        actions.push(`<button class="btn btn-sm btn-danger" data-reject="${esc(a.id)}" type="button">見送り</button>`);
      } else {
        actions.push(`<button class="btn btn-sm btn-outline" data-pending="${esc(a.id)}" type="button">承認待ちに戻す</button>`);
      }
      if (a.downloadStatus === "downloaded") {
        actions.push(`<button class="btn btn-sm btn-outline" data-reset="${esc(a.id)}" type="button">DL解除</button>`);
      }
      if (a.email) {
        const href =
          `mailto:${a.email}` +
          `?subject=${encodeURIComponent("【テスト申込について】" + testTitleOf(a.testId))}` +
          `&body=${encodeURIComponent(` ${a.name} 様\n\nテスト「${testTitleOf(a.testId)}」の申込について…\n`)}`;
        actions.push(`<a class="btn btn-sm btn-ghost" href="${esc(href)}">メール</a>`);
      }

      const dl = a.downloadStatus === "downloaded"
        ? ` <span class="badge badge-downloaded">DL済み</span>`
        : "";

      return `
        <div class="card" style="margin-bottom:12px;padding:16px">
          <div class="row" style="justify-content:space-between">
            <div>
              <div class="row">
                <strong>${esc(a.name || "—")}</strong>
                <span class="muted">${esc(a.school || "")} ${esc(a.grade || "")}</span>
                ${statusBadge(a.status)}${dl}
              </div>
              <div class="muted" style="margin-top:4px">
                テスト: ${esc(testTitleOf(a.testId))}<br>
                メール: ${esc(a.email || "—")} / 申込日: ${fmtDate(a.createdAt)}
              </div>
            </div>
            <div class="row">${actions.join("")}</div>
          </div>
        </div>`;
    })
    .join("");
}

async function setAppStatus(id, status) {
  try {
    await updateDoc(doc(db, "applications", id), { status, updatedAt: serverTimestamp() });
    toast(status === "approved" ? "承認しました" : status === "rejected" ? "見送りにしました" : "承認待ちに戻しました");
    await loadApplications();
  } catch (err) {
    console.error(err);
    toast("更新に失敗しました");
  }
}

$("app-filter").addEventListener("change", renderApplications);

$("app-list").addEventListener("click", async (e) => {
  const approve = e.target.closest("[data-approve]");
  const reject = e.target.closest("[data-reject]");
  const pending = e.target.closest("[data-pending]");
  const reset = e.target.closest("[data-reset]");

  if (approve) await setAppStatus(approve.dataset.approve, "approved");
  if (reject) await setAppStatus(reject.dataset.reject, "rejected");
  if (pending) await setAppStatus(pending.dataset.pending, "pending");

  if (reset) {
    if (!confirm("ダウンロードを解除しますか？（生徒が再ダウンロードできるようになります）")) return;
    try {
      await updateDoc(doc(db, "applications", reset.dataset.reset), {
        downloadStatus: "none",
        downloadedAt: null,
      });
      toast("ダウンロードを解除しました");
      await loadApplications();
    } catch (err) {
      console.error(err);
      toast("更新に失敗しました");
    }
  }
});

/* ================= 採点管理 ================= */

let gradingCsv = null; // CSV書き出し用の直近データ

/** CSVをBOM付きでダウンロード（Excel対応） */
function downloadCsv(filename, rows) {
  const esc2 = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(esc2).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fillGradingSelect() {
  const select = $("grading-test");
  const current = select.value;
  select.innerHTML =
    `<option value="">選択してください</option>` +
    tests
      .map((t) => `<option value="${esc(t.id)}">${esc(t.title || "無題")}（${esc(t.subject || "—")}）</option>`)
      .join("");
  if (tests.some((t) => t.id === current)) select.value = current;
}

async function loadGrading() {
  const testId = $("grading-test").value;
  const box = $("grading-body");

  if (!testId) {
    box.innerHTML = `<div class="empty">テストを選択すると、申込者の一覧が表示されます。</div>`;
    gradingCsv = null;
    $("export-csv").disabled = true;
    return;
  }

  const test = tests.find((t) => t.id === testId);
  const [appSnap, scoreSnap, subSnap] = await Promise.all([
    getDocs(query(collection(db, "applications"), where("testId", "==", testId))),
    getDocs(query(collection(db, "scores"), where("testId", "==", testId))),
    getDocs(query(collection(db, "submissions"), where("testId", "==", testId))),
  ]);

  const apps = appSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
  apps.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  const scores = {};
  scoreSnap.docs.forEach((d) => {
    const s = { id: d.id, ...d.data() };
    scores[s.uid] = s;
  });

  const photosByUid = {};
  subSnap.docs.forEach((d) => {
    const s = { id: d.id, ...d.data() };
    (photosByUid[s.uid] = photosByUid[s.uid] || []).push(s);
  });
  Object.values(photosByUid).forEach((list) =>
    list.sort((a, b) => (a.createdAt?.seconds || 0) - (b.createdAt?.seconds || 0))
  );

  if (!apps.length) {
    box.innerHTML = `<div class="empty">このテストへの申込はまだありません。</div>`;
    gradingCsv = null;
    $("export-csv").disabled = true;
    return;
  }

  const max = test && test.maxScore ? test.maxScore : "?";
  const rows = apps
    .map((a) => {
      const s = scores[a.uid];
      const graded = s && typeof s.score === "number";
      return `
        <tr data-row="${esc(a.uid)}">
          <td>
            <strong>${esc(a.name || "—")}</strong><br>
            <span class="muted">${esc(a.school || "")} ${esc(a.grade || "")}</span>
          </td>
          <td>${statusBadge(a.status)}${a.downloadStatus === "downloaded" ? ` <span class="badge badge-downloaded">DL済み</span>` : ""}</td>
          <td>${photoThumbs(photosByUid[a.uid])}</td>
          <td>
            <input class="input-sm" type="number" min="0" step="1" data-score
              value="${graded ? s.score : ""}" placeholder="/${max}">
          </td>
          <td><input class="input-sm" style="min-width:200px" data-comment maxlength="500"
              value="${esc(s?.comment || "")}" placeholder="コメント（任意）"></td>
          <td class="muted">${graded ? fmtDateTime(s.gradedAt) : "未採点"}</td>
          <td><button class="btn btn-sm btn-primary" data-save="${esc(a.uid)}" type="button">保存</button></td>
        </tr>`;
    })
    .join("");

  const totalPhotos = Object.values(photosByUid).reduce((n, list) => n + list.length, 0);
  box.innerHTML = `
    <p class="muted" style="margin-top:0">「${esc(test ? test.title : "")}」の申込者 ${apps.length}件 ／ 最大 ${max}点 ／ 提出写真 ${totalPhotos}枚（クリックで拡大）</p>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>申込者</th><th>状態</th><th>提出写真</th><th>得点</th><th>コメント</th><th>採点日</th><th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;

  // CSV書き出し用データを保持
  gradingCsv = {
    test,
    rows: apps.map((a) => {
      const s = scores[a.uid];
      return [
        a.name || "",
        a.school || "",
        a.grade || "",
        a.email || "",
        STATUS[a.status]?.[1] || a.status || "",
        a.downloadStatus === "downloaded" ? "DL済み" : "未",
        (photosByUid[a.uid] || []).length,
        s && typeof s.score === "number" ? s.score : "",
        s?.comment || "",
        s && s.gradedAt ? fmtDateTime(s.gradedAt) : "未採点",
      ];
    }),
  };
  $("export-csv").disabled = false;
}

$("export-csv").addEventListener("click", () => {
  if (!gradingCsv) return;
  const t = gradingCsv.test;
  downloadCsv(`採点結果_${(t && (t.title || t.subject)) || "test"}.csv`, [
    ["氏名", "学校", "学年", "メール", "申込状態", "ファイル", "提出写真枚数", "得点", "コメント", "採点日"],
    ...gradingCsv.rows,
  ]);
  toast("CSVを書き出しました");
});

$("grading-test").addEventListener("change", loadGrading);

$("grading-body").addEventListener("click", async (e) => {
  // 提出写真の拡大表示
  const img = e.target.closest("[data-view-img]");
  if (img) {
    openLightbox(img.src);
    return;
  }

  const btn = e.target.closest("[data-save]");
  if (!btn) return;

  const testId = $("grading-test").value;
  const test = tests.find((t) => t.id === testId);
  const uid = btn.dataset.save;
  const app = applications.find((a) => a.uid === uid && a.testId === testId)
    || applications.find((a) => a.uid === uid);
  const row = btn.closest("tr");
  const scoreInput = row.querySelector("[data-score]");
  const commentInput = row.querySelector("[data-comment]");

  const score = Number(scoreInput.value);
  if (scoreInput.value === "" || isNaN(score) || score < 0) {
    toast("得点を入力してください");
    scoreInput.focus();
    return;
  }
  if (test && test.maxScore && score > test.maxScore) {
    if (!confirm(`最大点数（${test.maxScore}点）を超えています。このまま保存しますか？`)) return;
  }

  btn.disabled = true;
  btn.textContent = "保存中…";

  try {
    await setDoc(
      doc(db, "scores", `${testId}_${uid}`),
      {
        testId,
        uid,
        applicationId: app ? app.id : "",
        name: app ? app.name || "" : "",
        school: app ? app.school || "" : "",
        testTitle: test ? test.title || "" : "",
        subject: test ? test.subject || "" : "",
        maxScore: test && test.maxScore ? test.maxScore : null,
        score,
        comment: commentInput.value.trim(),
        gradedAt: serverTimestamp(),
      },
      { merge: true }
    );
    toast("採点結果を保存しました");
    await loadGrading();
  } catch (err) {
    console.error(err);
    toast("保存に失敗しました");
    btn.disabled = false;
    btn.textContent = "保存";
  }
});

/* ================= タブ・起動 ================= */

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    ["tests", "applications", "grading"].forEach((name) => {
      $(`tab-${name}`).classList.toggle("hidden", name !== tab.dataset.tab);
    });
    if (tab.dataset.tab === "applications") loadApplications().catch(console.error);
    if (tab.dataset.tab === "grading") loadGrading().catch(console.error);
  });
});

(async function init() {
  if (!isConfigured) {
    $("gate").innerHTML = `<div class="alert alert-error">Firebaseが未設定のため、管理ページは使用できません。READMEのセットアップ手順をご確認ください。</div>`;
    return;
  }

  let user;
  try {
    user = await requireAdmin();
  } catch (err) {
    if (err && err.message === "forbidden") {
      $("gate").innerHTML = `
        <div class="alert alert-error">
          管理者アカウントのみアクセスできます。<br>
          管理者メール（<code>js/site-config.js</code> の adminEmail）でログインしてください。
        </div>
        <p style="margin-top:14px"><a class="btn btn-outline" href="index.html">トップへ戻る</a></p>`;
    }
    return; // 未ログイン時はリダイレクト中
  }

  $("gate").classList.add("hidden");
  $("admin-app").classList.remove("hidden");
  $("admin-user").textContent = `ログイン中: ${user.email}`;

  addFileRow(); // ファイル欄の初期行

  try {
    await loadTests();
    gradingReady = true;
  } catch (err) {
    console.error(err);
    $("test-list").innerHTML = `<div class="alert alert-error">読み込みに失敗しました: ${esc(err.message || err)}</div>`;
  }
})();
