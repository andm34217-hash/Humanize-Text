from flask import Flask, request, Response
import requests
from flask_cors import CORS

app = Flask(__name__)
CORS(app)

OLLAMA_URL = "http://localhost:11434/api/chat"

@app.route("/api/chat", methods=["POST"])
def chat():
    try:
        r = requests.post(OLLAMA_URL, json=request.json, stream=True)

        def generate():
            for chunk in r.iter_content(chunk_size=1024):
                yield chunk

        return Response(generate(), mimetype="application/json")

    except Exception as e:
        return {"error": str(e)}, 500

app.run(port=8000, host="0.0.0.0")
