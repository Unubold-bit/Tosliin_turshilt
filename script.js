"use strict";
// ⚠ PLACEHOLDER: өөрийн Supabase төслийн утгаар солино (Project Settings → API). Зөвхөн anon (public) key.
const SUPABASE_URL = "https://rtlppkftyahajuekxlwy.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_zszt4BOM_iNkVP-7zsKfGg_qJYtXcMI";

const BUCKET = "clean-photos";
const MAX = 6;
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const $ = (s) => document.querySelector(s);
const el = (t, p = {}, ...k) => {
    const n = Object.assign(document.createElement(t), p);
    n.append(...k.filter(Boolean));
    return n;
};
const note = (t) => el("li", { className: "empty" }, t);
const ext = (f) => (f.name.match(/\.(\w+)$/)?.[1] ?? "jpg").toLowerCase();
let user = null,
    isTeacher = false,
    picked = [],
    rooms = {};

async function loadRooms() {
    const { data, error } = await sb
        .from("rooms")
        .select("id, name")
        .order("name");
    if (error)
        return ($("#err").textContent =
            "Танхимын жагсаалтыг ачаалж чадсангүй.");
    const sel = $("#send").elements.room;
    rooms = Object.fromEntries(data.map((r) => [r.id, r.name]));
    sel.replaceChildren(
        sel.options[0],
        ...data.map((r) => el("option", { value: r.id }, r.name)),
    );
}

function card(r) {
    const name = rooms[r.room_id] ?? r.room_id;
    return el(
        "li",
        {},
        el(
            "div",
            { className: "thumbs" },
            ...(r.photo_urls ?? []).map((src) =>
                el("img", {
                    src,
                    alt: `${name} танхимын цэвэрлэгээ`,
                    loading: "lazy",
                }),
            ),
        ),
        el(
            "p",
            {},
            el("strong", {}, `Танхим ${name}`),
            ` · ${new Date(r.created_at).toLocaleString("sv-SE").slice(0, 16)}`,
        ),
    );
}

async function loadList() {
    const u = user;
    if (!u) return;
    let q = sb.from("clean_logs").select("room_id, photo_urls, created_at");
    if (!isTeacher) q = q.eq("user_id", u.id);
    const { data, error } = await q.order("created_at", { ascending: false });
    if (u !== user) return;
    $("#list").replaceChildren(
        ...(error
            ? [note("Бүртгэл ачаалж чадсангүй.")]
            : data.length
              ? data.map(card)
              : [note("Бүртгэл алга.")]),
    );
}

async function loadRole(u) {
    const { data } = await sb
        .from("profiles")
        .select("role")
        .eq("id", u.id)
        .maybeSingle();
    return data?.role === "teacher";
}

async function show(u) {
    if (u?.id === user?.id) return;
    user = u;
    picked = [];
    showPreview();
    $("#login").hidden = !!u;
    $("#app").hidden = $("#who").hidden = !u;
    $("#list").replaceChildren();
    if (!u) return;
    $("#name").textContent = u.email;
    isTeacher = await loadRole(u);
    if (u !== user) return;
    $("#name").textContent = u.email + (isTeacher ? " · Багш" : "");
    $("#title").textContent = isTeacher ? "Бүх илгээлт" : "Миний илгээсэн";
    await loadRooms();
    await loadList();
}

function showPreview() {
    $("#preview").replaceChildren(
        ...picked.map((f, i) => {
            const src = URL.createObjectURL(f);
            return el(
                "figure",
                {},
                el("img", {
                    src,
                    alt: f.name,
                    onload: () => URL.revokeObjectURL(src),
                }),
                el("button", {
                    type: "button",
                    ariaLabel: `${f.name} хасах`,
                    textContent: "×",
                    onclick: () => {
                        picked.splice(i, 1);
                        showPreview();
                    },
                }),
            );
        }),
    );
}

$("#login").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const { error } = await sb.auth.signInWithPassword({
        email: f.email.value.trim(),
        password: f.pass.value,
    });
    $("#msg").textContent = error
        ? error.code === "email_not_confirmed"
            ? "И-мэйл баталгаажаагүй байна."
            : error.status === 400
              ? "И-мэйл эсвэл нууц үг буруу байна."
              : error.message
        : "";
    if (!error) e.target.reset();
};

$("#logout").onclick = () => sb.auth.signOut();

$("#send").elements.photos.onchange = (e) => {
    const all = [
        ...picked,
        ...[...e.target.files].filter((f) => f.type.startsWith("image/")),
    ];
    $("#err").textContent =
        all.length > MAX ? `Хамгийн ихдээ ${MAX} зураг сонгоно.` : "";
    picked = all.slice(0, MAX);
    e.target.value = "";
    showPreview();
};

$("#send").onsubmit = async (e) => {
    e.preventDefault();
    const err = $("#err"),
        room = e.target.elements.room.value,
        btn = $("#send button:not([type])");
    if (!room) return (err.textContent = "Танхим сонгоно уу.");
    if (!picked.length)
        return (err.textContent = "Дор хаяж нэг зураг сонгоно уу.");
    err.textContent = "";
    btn.disabled = true;
    const store = sb.storage.from(BUCKET),
        uid = user.id,
        t = Date.now(),
        paths = [];
    try {
        for (const [i, f] of picked.entries()) {
            const path = `${uid}/${t}-${i}.${ext(f)}`;
            const { error } = await store.upload(path, f, {
                contentType: f.type,
            });
            if (error) throw error;
            paths.push(path);
        }
        const photo_urls = paths.map(
            (p) => store.getPublicUrl(p).data.publicUrl,
        );
        const { error } = await sb
            .from("clean_logs")
            .insert({ user_id: uid, room_id: room, photo_urls });
        if (error) throw error;
    } catch (x) {
        err.textContent = `Илгээж чадсангүй: ${x.message}`;
        if (paths.length) await store.remove(paths);
        return;
    } finally {
        btn.disabled = false;
    }
    picked = [];
    e.target.reset();
    showPreview();
    await loadList();
};

if (SUPABASE_URL.includes("YOUR-"))
    $("#msg").textContent =
        "script.js дотор SUPABASE_URL, SUPABASE_ANON_KEY-г тохируулна уу.";
sb.auth.onAuthStateChange((_event, session) => {
    show(session?.user ?? null);
});
sb.auth.getSession().then(({ data }) => show(data.session?.user ?? null));
