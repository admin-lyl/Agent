// A real child process for service ownership / shutdown tests. No GPU work.
const [port, installationId] = process.argv.slice(2);
let busy = false;
Bun.serve({
    port: Number(port), hostname: "127.0.0.1", fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/h3-studio/identity") return Response.json({installationId, pid: process.pid});
        if (path === "/queue") return Response.json({queue_running: busy ? [[0, "test-job"]] : [], queue_pending: []});
        if (path === "/busy") {
            busy = true;
            return Response.json({busy});
        }
        if (path === "/idle") {
            busy = false;
            return Response.json({busy});
        }
        if (path === "/exit") {
            setTimeout(() => process.exit(7), 30);
            return new Response("bye");
        }
        return Response.json({system: {comfyui_version: "test"}});
    }
});
console.info("fixture service ready");
