// AI viết kịch bản cho mọi trang, dùng Workers AI của Cloudflare: gói miễn phí có 10.000 Neuron mỗi ngày, hết thì báo lỗi chứ không trừ tiền.
// Chạy trong Durable Object (AiProxy) vì phải đọc nhiều chữ, Worker miễn phí chỉ có 10 ms CPU mỗi lượt.
// Trả chữ về dần, mỗi dòng một JSON: {model, ma} · {viec:'nghi'|'viet'} · {lai:1} bỏ chữ cũ, đổi model · {chu} · {xong, chu, model, ma} · {loi}
export const MODELS = [
  // SEA-LION luyện riêng cho tiếng Đông Nam Á, viết 1 phút phim mất chừng 15 giây. Gemma mà để nghĩ thì quá 1 phút rưỡi chưa ra chữ.
  { ma: 'sealion', ten: 'SEA-LION v4 27B', id: '@cf/aisingapore/gemma-sea-lion-v4-27b-it', them: { max_tokens: 12000 } },
  { ma: 'gemma', ten: 'Gemma 4 26B', id: '@cf/google/gemma-4-26b-a4b-it', them: { max_completion_tokens: 12000, chat_template_kwargs: { enable_thinking: false } } },
  { ma: 'gptoss', ten: 'GPT-OSS 120B', id: '@cf/openai/gpt-oss-120b', them: { max_tokens: 12000 } },
];

const hetLuot = s => /neuron|daily|4006|quota/i.test(s);
function loiAI(e) {
  const s = String(e && e.message || e);
  if (hetLuot(s)) return 'Đã hết lượt AI miễn phí của hôm nay. Mai có lại (7 giờ sáng), hoặc dùng nút chép câu lệnh sang ChatGPT.';
  return 'AI đang bận, lát nữa bấm lại. (' + s.slice(0, 160) + ')';
}

// Mỗi model trả một kiểu: chat (choices.delta), kiểu cũ (response), Responses API (output_text.delta)
export function docDong(d) {
  const c = d.choices && d.choices[0], x = c && (c.delta || c.message) || {};
  const nghi = !!(x.reasoning_content || x.reasoning || /reasoning/.test(d.type || ''));
  let chu = typeof x.content === 'string' ? x.content : '';
  if (!chu && !c && typeof d.response === 'string') chu = d.response;
  if (!chu && d.type === 'response.output_text.delta') chu = d.delta || '';
  return { chu, nghi, cat: !!c && c.finish_reason === 'length' };
}

export function vietKichBan(ai, { lenh, system, ma }) {
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(), enc = new TextEncoder();
  const gui = o => w.write(enc.encode(JSON.stringify(o) + '\n'));
  let doc = null;
  w.closed.catch(() => { if (doc) doc.cancel().catch(() => {}); });     // bấm Dừng hoặc tắt trang: ngừng luôn, khỏi phí lượt
  (async () => {
    const dau = MODELS.findIndex(m => m.ma === ma), thu = dau < 0 ? MODELS : [...MODELS.slice(dau), ...MODELS.slice(0, dau)];
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: lenh }];
    let loi = null;
    for (const m of thu) {
      let chu = '', cat = false, viec = '';
      const lam = async v => { if (v !== viec) { viec = v; await gui({ viec: v }); } };
      await gui({ model: m.ten, ma: m.ma, lai: 1 }); await lam('nghi');
      try {
        const s = await ai.run(m.id, { messages, stream: true, ...m.them });
        doc = s.getReader(); const g = new TextDecoder(); let dem = '';
        for (;;) {
          const { done, value } = await doc.read(); if (done) break;
          dem += g.decode(value, { stream: true });
          const L = dem.split('\n'); dem = L.pop();
          for (const l of L) {
            const t = l.replace(/^data:\s*/, '').trim();
            if (l === t || !t || t === '[DONE]') continue;
            const d = JSON.parse(t); if (d.error || d.errors) throw Error(JSON.stringify(d.error || d.errors));
            const x = docDong(d); cat = cat || x.cat;
            if (x.chu) { chu += x.chu; await lam('viet'); await gui({ chu: x.chu }); } else if (x.nghi) await lam('nghi');
          }
        }
        if (chu.trim().length < 40) throw Error('AI không viết ra kịch bản');
        return gui({ xong: 1, chu, model: m.ten, ma: m.ma, cat });
      } catch (e) { loi = e; if (hetLuot(String(e && e.message || e))) break; }
    }
    await gui({ loi: loiAI(loi) });
  })().catch(e => gui({ loi: loiAI(e) }).catch(() => {})).finally(() => w.close().catch(() => {}));
  return new Response(readable, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
