// Claude viết kịch bản cho mọi trang. Chạy trong Durable Object đặt ở Mỹ (AiProxy), trả chữ về dần theo từng dòng JSON:
// {model} model đang chạy · {viec:'nghi'|'tim'|'viet'} · {chu} chữ mới · {xong,chu,model,...} · {loi}
import Anthropic from '@anthropic-ai/sdk';

export const MODEL_VIET = 'claude-opus-5-6';
const GIA = { vao: 4, ra: 20, tim: 0.01 };          // đô cho 1 triệu token vào / ra của MODEL_VIET, và cho mỗi lượt tìm web
const NGUON = ['roc-taiwan.org', 'studyintaiwan.org', 'edu.tw', 'gov.tw', 'go.kr', 'ac.kr', 'gov.vn', 'mofa.go.kr', 'studyinkorea.go.kr', 'hikorea.go.kr'];

// claude-opus-5-6 -> Claude Opus 5.6
export const tenModel = id => {
  const m = String(id || '').match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/);
  return m ? `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}` : String(id || 'Claude');
};

export function loiClaude(e) {
  const s = String(e && e.message || e);
  if (/credit balance|billing/i.test(s)) return 'Tài khoản Claude API đã hết tiền. Vào platform.claude.com, mục Billing để nạp thêm.';
  if (e instanceof Anthropic.AuthenticationError) return 'Khóa Claude (CLAUDE_KEY) sai hoặc đã bị xóa. Hãy tạo khóa mới.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'Khóa Claude này không có quyền dùng ' + tenModel(MODEL_VIET) + '.';
  if (e instanceof Anthropic.NotFoundError) return 'Không tìm thấy model ' + tenModel(MODEL_VIET) + '.';
  if (e instanceof Anthropic.RateLimitError) return 'Đang gọi Claude quá nhanh, chờ một phút rồi bấm lại.';
  if (e instanceof Anthropic.BadRequestError) return 'Claude không nhận yêu cầu: ' + s.slice(0, 200);
  if (e instanceof Anthropic.APIConnectionError) return 'Mất kết nối tới Claude, hãy bấm lại.';
  if (e instanceof Anthropic.APIError) return 'Claude đang bận (' + (e.status || 'lỗi') + '), lát nữa bấm lại.';
  return 'Claude gặp lỗi: ' + s.slice(0, 200);
}

export function vietKichBan(khoa, { lenh, system, tim }) {
  const client = new Anthropic({ apiKey: String(khoa).trim() });
  const { readable, writable } = new TransformStream();
  const w = writable.getWriter(), enc = new TextEncoder();
  const gui = o => w.write(enc.encode(JSON.stringify(o) + '\n'));
  let dang = null;
  w.closed.catch(() => { if (dang) dang.abort(); });       // người dùng bấm Dừng hoặc tắt trang: ngừng gọi, khỏi tốn tiền
  (async () => {
    const messages = [{ role: 'user', content: lenh }], dung = { vao: 0, ra: 0, tim: 0 };
    let chu = '', cuoi = null, model = MODEL_VIET;
    await gui({ model: tenModel(model), viec: 'nghi' });
    for (let luot = 0; luot < 5; luot++) {
      dang = client.beta.messages.stream({
        model: MODEL_VIET, max_tokens: 64000, output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        ...(system ? { system } : {}),
        ...(tim ? { tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 6, allowed_domains: NGUON }] } : {}),
        messages,
      });
      for await (const ev of dang) {
        if (ev.type === 'message_start') { model = ev.message.model; await gui({ model: tenModel(model) }); }
        else if (ev.type === 'content_block_start') {
          const b = ev.content_block;
          if (b.type === 'fallback') { model = b.to.model; await gui({ model: tenModel(model) }); }
          else if (b.type === 'server_tool_use') await gui({ viec: 'tim' });
          else if (b.type === 'thinking') await gui({ viec: 'nghi' });
          else if (b.type === 'text') await gui({ viec: 'viet' });
        } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') { chu += ev.delta.text; await gui({ chu: ev.delta.text }); }
      }
      cuoi = await dang.finalMessage();
      const u = cuoi.usage;
      dung.vao += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
      dung.ra += u.output_tokens || 0; dung.tim += (u.server_tool_use && u.server_tool_use.web_search_requests) || 0;
      if (cuoi.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: cuoi.content });
    }
    if (cuoi.stop_reason === 'refusal') return gui({ loi: 'Claude từ chối viết nội dung này. Hãy đổi ý tưởng rồi thử lại.' });
    if (!chu.trim()) return gui({ loi: 'Claude chưa viết ra chữ nào, hãy bấm lại.' });
    await gui({
      xong: 1, chu, model: tenModel(model), cat: cuoi.stop_reason === 'max_tokens',
      gia: model.startsWith(MODEL_VIET) ? (dung.vao * GIA.vao + dung.ra * GIA.ra) / 1e6 + dung.tim * GIA.tim : null,
    });
  })().catch(e => gui({ loi: loiClaude(e) }).catch(() => {})).finally(() => w.close().catch(() => {}));
  return new Response(readable, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}
