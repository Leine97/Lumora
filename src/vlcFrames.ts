// Windows WebView2 maps the two frame slots read-only. No video bytes travel
// through the command bridge. Android draws directly on its native texture.
type SharedEvent = Event & {
  additionalData: { lumora: string };
  getBuffer(): ArrayBuffer;
};
export function attachFrames(
  canvas: HTMLCanvasElement,
  id: string,
  fail: () => void,
) {
  const host = (
    window as Window & {
      chrome?: {
        webview?: EventTarget & { releaseBuffer(b: ArrayBuffer): void };
      };
    }
  ).chrome?.webview;
  if (!host) return () => {};
  let frame = 0,
    buffer: ArrayBuffer | undefined,
    cleanup = () => {};
  function receive(event: Event) {
    const e = event as SharedEvent;
    if (e.additionalData?.lumora !== id) return;
    buffer = e.getBuffer();
    const header = new Uint32Array(buffer, 0, 16);
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) return fail();
    const program = gl.createProgram()!;
    for (const [type, src] of [
      [
        gl.VERTEX_SHADER,
        `#version 300 es
     out vec2 uv;
     void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=vec2(p.x,1.-p.y);gl_Position=vec4(p*2.-1.,0.,1.);}`,
      ],
      [
        gl.FRAGMENT_SHADER,
        `#version 300 es
     precision mediump float;
     in vec2 uv; uniform sampler2D image; out vec4 color;
     void main(){color=vec4(texture(image,uv).bgr,1.);}`,
      ],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return fail();
    gl.useProgram(program);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    cleanup = () => {
      gl.deleteTexture(tex);
      gl.deleteProgram(program);
    };
    let serial = 0;
    const draw = () => {
      if (!buffer) return;
      if (header[0] !== serial) {
        serial = header[0];
        const [w, h, pitch, offset] = header.subarray(1, 5);
        if (!w || !h || pitch < w * 4 || offset + pitch * h > buffer.byteLength)
          return fail();
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
          gl.viewport(0, 0, w, h);
        }
        gl.pixelStorei(gl.UNPACK_ROW_LENGTH, pitch / 4);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          w,
          h,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          new Uint8Array(buffer, offset, pitch * h),
        );
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
  }
  host.addEventListener("sharedbufferreceived", receive);
  return () => {
    host.removeEventListener("sharedbufferreceived", receive);
    cancelAnimationFrame(frame);
    cleanup();
    if (buffer) host.releaseBuffer(buffer);
    buffer = undefined;
    canvas.width = 1;
  };
}
