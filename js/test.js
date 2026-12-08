// テスト詳細ページ: 表示・申込
import {
  db, auth, isConfigured, isAdminUser, watchAuth, esc, toast, SITE,
} from "./app.js";
import {
  doc, getDoc, collection, query, where, getDocs, addDoc, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  createUserWithEmailAndPassword,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const $ = (id) => document.getElementById(id);

let test = null;
let currentUser = null;
let setupDone = false;
let submitting = false;

function show(id) { $(id).classList.remove("hidden"); }
function hide(id) { $(id).classList.add("hidden"); }

function applyError(message) {
  if (!message) { hide("apply-error"); return; }
  $("apply-error").textContent = message;
  show("apply-error");
}

function firebaseErrorMessage(err) {
  switch (err?.code) {
    case "auth/email-already-in-use":
      return "このメールアドレスは既に登録されています。ログインしてから申込してください。";
    case "auth/weak-password":
      return "パスワードは6文字以上で入力してください。";
    case "auth/invalid-email":
      return "メールアドレスの形式が正しくありません。";
    case "permission-denied":
      return "申込の保存に失敗しました。管理者にお問い合わせください。";
    default:
      return "エラーが発生しました: " + (err?.message || err);
  }
}

async function init() {
  if (!isConfigured) {
    $("detail-loading").textContent =
      "Firebaseが未設定のため、読み込めません。READMEのセットアップ手順をご確認ください。";
    return;
  }
  watchAuth(async (user) => {
    currentUser = user;
    if (setupDone) return;
    setupDone = true;
    await setup();
  });
}

async function setup() {
  const testId = new URLSearchParams(location.search).get("testId");
  if (!testId) {
    $("detail-loading").textContent = "テストが指定されていません。";
    return;
  }

  try {
    const snap = await getDoc(doc(db, "tests", testId));
    if (!snap.exists()) {
      $("detail-loading").textContent = "テストが見つかりませんでした。";
      return;
    }
    test = { id: snap.id, ...snap.data() };
  } catch (e) {
    console.error(e);
    $("detail-loading").textContent =
      e.code === "permission-denied"
        ? "このテストは公開されていません。"
        : "テストの読み込みに失敗しました。";
    return;
  }

  const isAdmin = !!currentUser && isAdminUser(currentUser);
  if (test.status !== "published" && !isAdmin) {
    $("detail-loading").textContent = "このテストは公開されていません。";
    return;
  }

  renderDetail();

  if (currentUser) {
    try {
      const dup = await getDocs(
        query(
          collection(db, "applications"),
          where("testId", "==", test.id),
          where("uid", "==", currentUser.uid)
        )
      );
      if (!dup.empty) {
        renderStatus(dup.docs[0].data());
        return;
      }
    } catch (e) {
      console.error(e);
    }
    renderApplyForm(true);
  } else {
    renderApplyForm(false);
  }
}

function renderDetail() {
  document.title = `${test.title || "テスト"} | ${SITE.name}`;
  $("d-subject").textContent = test.subject || "テスト";
  $("d-title").textContent = test.title || "無題";
  $("d-deadline").textContent = test.deadline
    ? String(test.deadline).replace(/-/g, "/")
    : "指定なし";
  $("d-max").textContent = test.maxScore ? `${test.maxScore}点` : "—";
  const nFiles = test.files && test.files.length ? test.files.length : test.fileUrl ? 1 : 0;
  $("d-file").textContent = nFiles
    ? `${nFiles}件（承認後に表示）`
    : "—";
  $("d-desc").textContent = test.description || "説明はありません。";
  $("d-status").textContent = test.status === "published" ? "" : "（非公開・管理者閲覧中）";
  hide("detail-loading");
  show("detail");
}

function renderStatus(app) {
  const map = {
    pending: ["badge-pending", "承認待ち"],
    approved: ["badge-approved", "承認済み"],
    rejected: ["badge-rejected", "見送り"],
  };
  const [cls, label] = map[app.status] || ["badge-draft", app.status || "—"];
  let message = "管理者の承認をお待ちください。承認されるとマイページからダウンロードできます。";
  if (app.status === "approved") {
    message = "承認されています。マイページからテストをダウンロードできます。";
  } else if (app.status === "rejected") {
    message = "申し訳ありませんが、この申込は見送りとなりました。ご不明な点は管理者までお問い合わせください。";
  }
  $("status-body").innerHTML = `
    <div class="row">
      <span class="badge ${cls}">${label}</span>
      <span class="muted">このテストは申込済みです</span>
    </div>
    <p>${esc(message)}</p>
    <div class="row">
      <a class="btn btn-primary" href="dashboard.html">マイページへ</a>
      <a class="btn btn-outline" href="index.html">テスト一覧へ</a>
    </div>`;
  hide("apply-card");
  show("status-card");
}

function renderApplyForm(loggedIn) {
  if (loggedIn) {
    hide("email-field");
    hide("pw-field");
    $("login-hint").textContent = `ログイン中: ${currentUser.email}　このアカウントで申込します。`;
    show("login-hint");
  }
  show("apply-card");
}

function renderSuccess(info) {
  const body = [
    `テスト名: ${test.title || ""}`,
    `氏名: ${info.name}`,
    `学校名: ${info.school}`,
    `学年: ${info.grade}`,
    `メールアドレス: ${info.email}`,
    "",
    "上記のテストに申込しました。よろしくお願いします。",
  ].join("\n");
  $("success-mail").href =
    `mailto:${SITE.contactEmail}` +
    `?subject=${encodeURIComponent("【テスト申込】" + (test.title || "") + " / " + info.name)}` +
    `&body=${encodeURIComponent(body)}`;
  hide("apply-card");
  show("success-card");
}

$("apply-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (submitting || !test) return;
  applyError(null);

  const name = $("f-name").value.trim();
  const school = $("f-school").value.trim();
  const grade = $("f-grade").value;
  const email = $("f-email").value.trim();
  const password = $("f-password").value;

  if (!name || !school || !grade) {
    applyError("氏名・学校名・学年を入力してください。");
    return;
  }
  if (!$("f-agree").checked) {
    applyError("注意事項への同意が必要です。");
    return;
  }
  if (!currentUser) {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      applyError("メールアドレスを正しく入力してください。");
      return;
    }
    if (password.length < 6) {
      applyError("パスワードは6文字以上で入力してください。");
      return;
    }
  }

  submitting = true;
  const btn = $("apply-btn");
  btn.disabled = true;
  btn.textContent = "送信中…";

  try {
    let user = currentUser;
    if (!user) {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      user = cred.user;
      currentUser = user;
    }

    const dup = await getDocs(
      query(
        collection(db, "applications"),
        where("testId", "==", test.id),
        where("uid", "==", user.uid)
      )
    );
    if (!dup.empty) {
      renderStatus(dup.docs[0].data());
      return;
    }

    await addDoc(collection(db, "applications"), {
      testId: test.id,
      uid: user.uid,
      name,
      school,
      grade,
      email: user.email || email,
      status: "pending",
      downloadStatus: "none",
      createdAt: serverTimestamp(),
    });

    renderSuccess({ name, school, grade, email: user.email || email });
    toast("申込を受け付けました");
  } catch (err) {
    console.error(err);
    applyError(firebaseErrorMessage(err));
    submitting = false;
    btn.disabled = false;
    btn.textContent = "このテストに申し込む";
  }
});

init();
