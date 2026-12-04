import { useEffect, useRef, useState, type FormEvent } from "react";
import { createBrowserRouter, Link, Navigate, Outlet, useLocation, useNavigate } from "react-router";
import { Character, Robot } from "../components/Characters";
import { isSoundOn, playLevelUp, playSave, playUnlock, setSoundOn, speakArabic, stopVoice, unlockAudio } from "../lib/sounds";
import { DrawingTool, PhotoTool, SizeDrawingTool } from "../components/CollectionTools";
import { ArrowLeft, ArrowRight, Camera, Check, Pencil, Shield, Sparkle } from "../components/Icons";
import { Logo, Shell } from "../components/Shell";
import { SubmissionError, arabicMessageFor, createSubmissionKey, supabaseCollectionRepository } from "../services/collectionService";
import type { AnimalId, ChallengeId, CollectionMethod, DigitSample, SubmissionInput } from "../types/game";
import Admin from "./AdminPanel";
import { GameProvider, useGame } from "./gameContext";

const animals: { id: AnimalId; name: string; caption: string; color: string }[] = [
  { id: "bear", name: "دبدوب", caption: "اختَرني!", color: "peach" },
  { id: "fox", name: "فوفو", caption: "اختَرني!", color: "lavender" },
  { id: "bunny", name: "لوزة", caption: "اختَريني!", color: "yellow" },
  { id: "cat", name: "مشمش", caption: "اختَريني!", color: "pink" },
];

const challenges: { id: ChallengeId; title: string; desc: string; tag: string; icon: string }[] = [
  { id: "normal", title: "اكتب عادي", desc: "بيدك المفضّلة", tag: "سهل", icon: "✎" },
  { id: "other-hand", title: "اليد الثانية", desc: "هل تستطيع؟", tag: "مضحك", icon: "↝" },
  { id: "free", title: "من دون مساعدة", desc: "أنت تعرفه!", tag: "شجاع", icon: "★" },
  { id: "scale", title: "كبير وصغير", desc: "جرّب الحجمين", tag: "مرح", icon: "Aa" },
  { id: "mystery", title: "رقم مفاجأة", desc: "اكشف السر!", tag: "غامض", icon: "؟" },
];

function Root() {
  return <GameProvider><Outlet /></GameProvider>;
}

function Welcome() {
  return (
    <main className="welcome" dir="rtl">
      <header className="welcome-nav"><Logo /><Link to="/admin" className="parent-link"><Shield /> دخول المشرف</Link></header>
      <div className="floating-digit d-one">١</div><div className="floating-digit d-two">٢</div><div className="floating-digit d-three">٣</div><div className="floating-digit d-zero">٠</div>
      <section className="welcome-copy">
        <span className="eyebrow"><Sparkle /> العب وارسم</span>
        <h1>هيا نكتب<br /><em>الأرقام!</em></h1>
        <p>اختر صديقك وارسم معه.</p>
        <Link to="/parent" className="primary-button hero-button">هيا بنا! <ArrowLeft /></Link>
      </section>
      <section className="welcome-art">
        <div className="robot-halo" />
        <Robot className="hero-robot" />
        <Character kind="bunny" className="peek bunny-peek" />
        <Character kind="fox" className="peek fox-peek" />
        <div className="speech">مرحباً! أنا <b>رقمون</b></div>
      </section>
      <div className="ground-wave" />
    </main>
  );
}

function ParentInfo() {
  const navigate = useNavigate();
  const { setChild } = useGame();
  const [consent, setConsent] = useState(false);
  const [consentShake, setConsentShake] = useState(0); // > 0 once the child tried to continue without agreeing
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!consent) { setConsentShake((n) => n + 1); return; }
    const form = new FormData(event.currentTarget);
    setChild({ nickname: String(form.get("nickname")), consent });
    navigate("/collect");
  };
  return (
    <Shell title="ما اسمك يا بطل؟" step={1}>
      <div className="name-hero">
        <Robot />
        <span>أهلاً بك!</span>
      </div>
      <form className="parent-form simple-form" onSubmit={submit}>
        <label className="full nickname-field"><span>اكتب لقبك هنا</span><input required name="nickname" maxLength={16} placeholder="مثال: سارة" autoFocus /></label>
        <label key={consentShake} className={`consent full${consentShake > 0 && !consent ? " consent-error" : ""}`}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <i><Check /></i><span><b>أوافق على حفظ الرسومات</b></span>
        </label>
        {consentShake > 0 && !consent && <p className="consent-hint" role="alert">⚠️ ضع علامة ✓ على الموافقة أولاً لنبدأ</p>}
        <button className="primary-button full big-action">التالي <ArrowLeft /></button>
      </form>
    </Shell>
  );
}

function CharacterSelection() {
  const navigate = useNavigate();
  const { animal, setAnimal } = useGame();
  return (
    <Shell title="من صديقك؟" step={2}>
      <p className="subtitle">المس الشخصية التي تحبها</p>
      <div className="animal-grid">
        {animals.map((item) => (
          <button key={item.id} className={`animal-card ${item.color} ${animal === item.id ? "selected" : ""}`} onClick={() => setAnimal(item.id)}>
            <span className="selection-check"><Check /></span>
            <Character kind={item.id} />
            <strong>{item.name}</strong><small>{item.caption}</small>
          </button>
        ))}
      </div>
      <button className="primary-button centered big-action" onClick={() => navigate("/challenges")}>هيا مع {animals.find((a) => a.id === animal)?.name}! <ArrowLeft /></button>
    </Shell>
  );
}

function ChallengeSelection() {
  const navigate = useNavigate();
  const { challenge, setChallenge, animal } = useGame();
  return (
    <Shell title="اختر لعبة" step={3}>
      <div className="challenge-layout">
        <div className="challenge-side"><Character kind={animal} /><div className="speech compact-speech">أي لعبة؟</div></div>
        <div className="challenge-grid">
          {challenges.map((item) => (
            <button key={item.id} className={challenge === item.id ? "challenge-card selected" : "challenge-card"} onClick={() => setChallenge(item.id)}>
              <span className="challenge-icon">{item.icon}</span><span><small>{item.tag}</small><strong>{item.title}</strong><em>{item.desc}</em></span><i><Check /></i>
            </button>
          ))}
        </div>
      </div>
      <button className="primary-button centered big-action" onClick={() => navigate("/collect")}>ابدأ! <ArrowLeft /></button>
    </Shell>
  );
}

const levelFlow: { name: string; short: string; title: string; instruction: string; challenge: ChallengeId; intro: { voice: string; icon: string; title: string; text: string } }[] = [
  { name: "المستوى الأول", short: "أتتبّع", title: "ابدأ بهدوء… أنت تستطيع!", instruction: "تتبّع الرقم واكتبه فوق الخط", challenge: "normal", intro: { voice: "أهلاً بك يا بطل! هيا نتتبّع الأرقام معاً.", icon: "🌟", title: "أهلاً بك يا بطل!", text: "ابدأ بهدوء وتتبّع كل رقم بيدك المفضّلة. أنا واثق أنك تستطيع!" } },
  { name: "المستوى الثاني", short: "يد أخرى", title: "هل تكتب بيدك الأخرى؟ أتحدّاك!", instruction: "بدّل يدك وتتبّع الرقم", challenge: "other-hand", intro: { voice: "هل تستطيع أن تكتب بيدك الأخرى الآن؟ أراهن أنك تستطيع! بدّل يدك وجرّب.", icon: "🖐️", title: "تحدٍّ جديد!", text: "أراهن أنك تستطيع الكتابة بيدك الأخرى! بدّل يدك وجرّب… لا يهم إن كان الخط مهتزاً، المحاولة وحدها بطولة! 💪" } },
  { name: "المستوى الثالث", short: "وحدي", title: "أصبحت محترفاً!", instruction: "اكتب الرقم من دون مساعدة", challenge: "free", intro: { voice: "أصبحت محترفاً! اكتب كل رقم وحدك، من دون أي مساعدة.", icon: "🚀", title: "أصبحت محترفاً!", text: "الآن اكتب كل رقم وحدك من دون أي مساعدة. أعرف أنك تستطيع!" } },
  { name: "المستوى الرابع", short: "الأحجام", title: "صغير جداً أم كبير جداً؟", instruction: "اكتب الرقم بحجمين مختلفين", challenge: "scale", intro: { voice: "المستوى الأخير! اكتب كل رقم صغيراً جداً، ثم كبيراً جداً.", icon: "🔍", title: "المستوى الأخير!", text: "اكتب كل رقم مرتين: مرة صغيراً جداً ومرة كبيراً جداً. أرني مهارتك!" } },
];

function Collect() {
  const navigate = useNavigate();
  const { animal, addSample, writerId } = useGame();
  const [level, setLevel] = useState(0);
  const [method, setMethod] = useState<CollectionMethod>("drawing");
  const [digit, setDigit] = useState(0);
  const [score, setScore] = useState(0);
  const [saved, setSaved] = useState(false);
  const [levelComplete, setLevelComplete] = useState(false);
  const [bonusPhoto, setBonusPhoto] = useState(false);
  const [bonusEarned, setBonusEarned] = useState(false);
  const [showIntro, setShowIntro] = useState(true); // popup when a level starts
  const [soundOn, setSoundState] = useState(isSoundOn());
  const [saveError, setSaveError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const attempts = useRef(new Map<string, string>());
  const savedSizes = useRef(new Set<string>());
  const currentLevel = levelFlow[level];
  const soundButton = <button className="sound-toggle" aria-label={soundOn ? "إيقاف الصوت" : "تشغيل الصوت"} onClick={() => { setSoundOn(!soundOn); setSoundState(!soundOn); }}>{soundOn ? "🔊" : "🔇"}</button>;

  useEffect(() => { setSaveError(""); }, [method, bonusPhoto, level, digit]);

  // Phones only allow sound after a touch: unlock on the first tap anywhere.
  useEffect(() => {
    window.addEventListener("pointerdown", unlockAudio);
    return () => window.removeEventListener("pointerdown", unlockAudio);
  }, []);

  // New level: "unlocked" sound, then the Arabic voice reads the message (recorded /audio/level-N.mp3 if present).
  useEffect(() => {
    if (!showIntro) return;
    if (level > 0) playUnlock();
    const timer = window.setTimeout(() => speakArabic(currentLevel.intro.voice, `/audio/level-${level + 1}.mp3`), level > 0 ? 900 : 300);
    return () => { window.clearTimeout(timer); stopVoice(); };
  }, [showIntro, level]);

  useEffect(() => { if (levelComplete) playLevelUp(); }, [levelComplete]);

  // One idempotency key per (level, digit, method). A retry after an error re-uses it, so the server
  // can never create a duplicate record; it is dropped once the sample is saved.
  const submit = async (input: Omit<SubmissionInput, "writerId" | "submissionKey">, scope: string): Promise<DigitSample | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setSubmitting(true);
    setSaveError("");
    if (!attempts.current.has(scope)) attempts.current.set(scope, createSubmissionKey());
    try {
      const saved = await supabaseCollectionRepository.save({ ...input, writerId, submissionKey: attempts.current.get(scope)! });
      attempts.current.delete(scope);
      return saved;
    } catch (error) {
      setSaveError(error instanceof SubmissionError ? error.message : arabicMessageFor("server"));
      return null;
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => {
      setDigit((current) => current + 1);
      setSaved(false);
      setMethod("drawing");
    }, 750);
    return () => window.clearTimeout(timer);
  }, [saved]);

  // Big/small level: two separate samples (challenge "small" and "big"), each a 64x64 image with its own idempotency key.
  const saveSizes = async ({ small, big }: { small: string; big: string }) => {
    for (const [kind, image] of [["small", small], ["big", big]] as const) {
      const done = `${level}:${digit}:${kind}`;
      if (savedSizes.current.has(done)) continue; // saved on an earlier attempt; never create a duplicate
      const sample = await submit({ digit, challenge: kind, method: "drawing", animal, croppedImageUrl: image }, `${level}:${digit}:${kind}`);
      if (!sample) return; // failed: the child can retry; sizes already saved are skipped
      savedSizes.current.add(done);
      addSample(sample);
    }
    playSave();
    setScore((current) => current + 10);
    if (digit === 9) setLevelComplete(true);
    else setSaved(true);
  };

  const save = async (croppedImageUrl: string, originalImageUrl?: string) => {
    const sample = await submit({ digit, challenge: currentLevel.challenge, method, animal, originalImageUrl, croppedImageUrl }, `${level}:${digit}:${method}`);
    if (!sample) return; // failed: no stars, the child can retry
    addSample(sample);
    playSave();
    setScore((current) => current + 10);
    if (digit === 9) setLevelComplete(true);
    else setSaved(true);
  };

  const saveBonus = async (originalImageUrl: string, croppedImageUrl: string) => {
    const sample = await submit({ digit: 9, challenge: currentLevel.challenge, method: "photo", animal, originalImageUrl, croppedImageUrl }, `${level}:bonus`);
    if (!sample) return;
    addSample(sample);
    playSave();
    setScore((current) => current + 30);
    setBonusPhoto(false);
    setBonusEarned(true);
  };

  const goToNextLevel = () => {
    if (level === levelFlow.length - 1) {
      navigate("/reward", { state: { score } });
      return;
    }
    setLevel((current) => current + 1);
    setShowIntro(true);
    setDigit(0);
    setMethod("drawing");
    setSaved(false);
    setLevelComplete(false);
    setBonusPhoto(false);
    setBonusEarned(false);
  };

  return (
    <Shell wide compact>
      {levelComplete && soundButton}
      {showIntro && (
        <div className="level-popup-backdrop" role="dialog" aria-modal="true" aria-label={currentLevel.intro.title}>
          <div className="level-popup" dir="rtl">
            <div className="level-popup-icon">{currentLevel.intro.icon}</div>
            <span className="round-label">{currentLevel.name}</span>
            <h2>{currentLevel.intro.title}</h2>
            <p>{currentLevel.intro.text}</p>
            <button className="secondary-button compact" onClick={() => speakArabic(currentLevel.intro.voice, `/audio/level-${level + 1}.mp3`)}>🔊 اسمع مرة أخرى</button>
            <button className="primary-button" autoFocus onClick={() => setShowIntro(false)}>هيا نبدأ! <ArrowLeft /></button>
          </div>
        </div>
      )}
      <div className="level-progress">
        {levelFlow.map((item, index) => <div key={item.name} className={`level-step ${index < level ? "done" : ""} ${index === level ? "active" : ""}`}><span>{index < level ? <Check /> : index + 1}</span><b>{item.short}</b></div>)}
        <i className="level-line"><span style={{ width: `${(level / 3) * 100}%` }} /></i>
      </div>
      {levelComplete ? (
        <div className="level-complete">
          <div className="game-score"><span>★</span><div><small>نقاطك</small><strong>{score}</strong></div></div>
          {!bonusPhoto ? <>
            <div className="level-medal">★</div>
            <span className="round-label">اكتمل {currentLevel.name}</span>
            <h1>رائع! كتبت كل الأرقام</h1>
            <p>هل تريد <b>٣٠ نقطة إضافية؟</b></p>
            <div className="paper-challenge">
              <Camera />
              <div><strong>اكتب الرقم على ورقة بيضاء</strong><small>ثم التقط له صورة واضحة</small></div>
              <span>+٣٠</span>
            </div>
            {bonusEarned && <div className="bonus-success"><Check /> حصلت على ٣٠ نقطة إضافية!</div>}
            <div className="tool-actions">
              {!bonusEarned && <button className="secondary-button photo-bonus-button" onClick={() => setBonusPhoto(true)}><Camera /> أصوّر الورقة</button>}
              <button className="primary-button" onClick={goToNextLevel}>{level === 3 ? "شاهد جائزتك" : "المستوى التالي"} <ArrowLeft /></button>
            </div>
          </> : <>
            <button className="back-button bonus-back" onClick={() => setBonusPhoto(false)}><ArrowRight /> رجوع</button>
            <h2 className="bonus-title">صوّر الرقم على ورقة بيضاء</h2>
            <PhotoTool onReady={saveBonus} />
            {submitting && <p className="submit-status" role="status">جارٍ الحفظ…</p>}
            {saveError && <p className="submit-error" role="alert">{saveError}</p>}
          </>}
        </div>
      ) : <>
      <div className="collection-header">
        <div className="header-text">
          <span className="round-label">{currentLevel.name}</span><h1>{currentLevel.title}</h1><p>{currentLevel.instruction}</p>
          <div className="game-score"><span>★</span><div><small>نقاطك</small><strong>{score}</strong></div></div>
        </div>
        <div className="target-digit" aria-label={`الرقم ${digit}`}>{digit}</div>
        <Character kind={animal} className="collection-character" />
        {soundButton}
      </div>
      {saved ? (
        <div className="saved-panel">
          <div className="points-pop">+١٠</div>
          <div className="saved-check"><Check /></div><h2>أحسنت!</h2>
          <div className="digit-run">{Array.from({ length: 10 }, (_, number) => <span key={number} className={number <= digit ? "done" : ""}>{number <= digit ? <Check /> : number}</span>)}</div>
          <p className="auto-next">ننتقل إلى الرقم {digit + 1}…</p>
        </div>
      ) : (
        <>
          <div className="digit-run top-run">{Array.from({ length: 10 }, (_, number) => <span key={number} className={number < digit ? "done" : number === digit ? "current" : ""}>{number < digit ? <Check /> : number}</span>)}</div>
          <div className="method-tabs">
            <button className={method === "drawing" ? "active" : ""} onClick={() => setMethod("drawing")}><Pencil /> اكتب هنا</button>
            <button className={method === "photo" ? "active" : ""} onClick={() => setMethod("photo")}><Camera /> صوّر الورقة</button>
          </div>
          <div className="tool-panel">
            {method === "photo"
              ? <PhotoTool onReady={(original, cropped) => save(cropped, original)} />
              : level === 3
                ? <SizeDrawingTool onReady={saveSizes} />
                : <DrawingTool digit={level < 2 ? digit : undefined} onReady={(data) => save(data)} />}
            {submitting && <p className="submit-status" role="status">جارٍ الحفظ…</p>}
            {saveError && <p className="submit-error" role="alert">{saveError}</p>}
          </div>
        </>
      )}
      </>}
    </Shell>
  );
}

function Reward() {
  const { animal, samples } = useGame();
  useEffect(() => { playLevelUp(); }, []);
  const location = useLocation();
  const finalScore = Number((location.state as { score?: number } | null)?.score ?? 0);
  return (
    <Shell back={false}>
      <div className="reward">
        <div className="star-burst"><span>★</span><span>★</span><span>★</span></div>
        <Character kind={animal} className="reward-character" celebrate />
        <span className="eyebrow"><Sparkle /> أحسنت!</span>
        <h1>أنت بطل الأرقام!</h1>
        <p>أنهيت المستويات الأربعة وجمعت</p>
        <div className="final-score"><span>★</span><strong>{finalScore}</strong><small>نقطة</small></div>
        <div className="reward-badge"><span>★</span><div><small>شارة جديدة</small><strong>مستكشف الأرقام</strong></div></div>
        <div className="tool-actions"><Link to="/" className="secondary-button">الصفحة الرئيسية</Link><Link to="/collect" className="primary-button">ابدأ من جديد <ArrowLeft /></Link></div>
      </div>
    </Shell>
  );
}

export const router = createBrowserRouter([
  {
    path: "/",
    Component: Root,
    children: [
      { index: true, Component: Welcome },
      { path: "parent", Component: ParentInfo },
      { path: "characters", element: <Navigate to="/collect" replace /> },
      { path: "challenges", element: <Navigate to="/collect" replace /> },
      { path: "collect", Component: Collect },
      { path: "reward", Component: Reward },
      { path: "admin", Component: Admin },
      { path: "*", element: <Navigate to="/" replace /> },
    ],
  },
]);