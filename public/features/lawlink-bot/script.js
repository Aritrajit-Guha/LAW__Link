document.addEventListener('DOMContentLoaded', () => {
    const chatContainer = document.getElementById('chatContainer');
    const userInput = document.getElementById('userInput');
    const askButton = document.getElementById('askButton');
    const typingIndicator = document.getElementById('typingIndicator');

    const baseURL = window.location.hostname.includes('localhost')
        ? 'http://localhost:5000'
        : 'https://law-link.onrender.com'; // ✅ Update this to your deployed URL

    userInput.focus();

    askButton.addEventListener('click', askQuestion);
    userInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') askQuestion();
    });

    askButton.addEventListener('mouseenter', () => {
        askButton.querySelector('i').style.transform = 'translateX(3px)';
    });

    askButton.addEventListener('mouseleave', () => {
        askButton.querySelector('i').style.transform = 'translateX(0)';
    });

    async function askQuestion() {
        const question = userInput.value.trim();
        if (!question) return;

        addMessage(question, 'user');
        userInput.value = '';
        typingIndicator.classList.add('active');

        try {
            await new Promise(resolve => setTimeout(resolve, 500));

            const response = await fetch(`${baseURL}/api/ask`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ question })
            });

            if (!response.ok) throw new Error('Network error');

            const data = await response.json();
            await typeResponse(data.answer);

        } catch (error) {
            addMessage("Sorry, I encountered an error processing your request. Please try again later.", 'bot');
            console.error('Error:', error);
        } finally {
            typingIndicator.classList.remove('active');
        }
    }

    function addMessage(text, sender) {
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${sender}-message`;

        const header = document.createElement('div');
        header.className = 'message-header';
        header.textContent = sender === 'bot' ? 'LawLink' : 'You';

        const content = document.createElement('div');
        content.className = 'message-content';
        renderMarkdown(content, text);

        messageDiv.appendChild(header);
        messageDiv.appendChild(content);
        chatContainer.appendChild(messageDiv);

        chatContainer.scrollTo({
            top: chatContainer.scrollHeight,
            behavior: 'smooth'
        });
    }

    async function typeResponse(text) {
        const messageDiv = document.createElement('div');
        messageDiv.className = 'message bot-message';

        const header = document.createElement('div');
        header.className = 'message-header';
        header.textContent = 'LawLink';

        const content = document.createElement('div');
        content.className = 'message-content';
        content.style.minHeight = '1em';

        messageDiv.appendChild(header);
        messageDiv.appendChild(content);
        chatContainer.appendChild(messageDiv);

        chatContainer.scrollTo({
            top: chatContainer.scrollHeight,
            behavior: 'smooth'
        });

        // Render complete blocks so Markdown is formatted consistently while
        // preserving the typing indicator during the short response delay.
        await new Promise(resolve => setTimeout(resolve, Math.min(text.length * 4, 900)));
        renderMarkdown(content, text);
        chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: 'smooth' });
    }

    function renderMarkdown(container, markdown) {
        container.replaceChildren();
        const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
        let list = null;

        const closeList = () => {
            if (list) container.appendChild(list);
            list = null;
        };

        for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line) { closeList(); continue; }
            if (/^(---+|___+|\*\*\*+)$/.test(line)) {
                closeList();
                const rule = document.createElement('hr');
                container.appendChild(rule);
                continue;
            }

            const heading = line.match(/^(#{1,4})\s+(.+)$/);
            if (heading) {
                closeList();
                const element = document.createElement(`h${Math.min(heading[1].length + 1, 5)}`);
                appendInline(element, heading[2]);
                container.appendChild(element);
                continue;
            }

            const item = line.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.*)$/);
            if (item) {
                const ordered = /^\d/.test(line);
                const type = ordered ? 'ol' : 'ul';
                if (!list || list.tagName.toLowerCase() !== type) {
                    closeList();
                    list = document.createElement(type);
                }
                const li = document.createElement('li');
                appendInline(li, item[1]);
                list.appendChild(li);
                continue;
            }

            closeList();
            const paragraph = document.createElement('p');
            appendInline(paragraph, line);
            container.appendChild(paragraph);
        }
        closeList();
    }

    // Inline Markdown is built with DOM nodes and textContent; model output is
    // never inserted as HTML, preventing answer text from running scripts.
    function appendInline(parent, source) {
        const tokenPattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|_(.+?)_/g;
        let last = 0;
        let match;
        while ((match = tokenPattern.exec(source)) !== null) {
            parent.appendChild(document.createTextNode(source.slice(last, match.index)));
            if (match[1] !== undefined) {
                const link = document.createElement('a');
                link.href = match[2];
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = match[1];
                parent.appendChild(link);
            } else {
                const strong = match[3] ?? match[4];
                const emphasis = match[5] ?? match[6];
                const element = document.createElement(strong !== undefined ? 'strong' : 'em');
                element.textContent = strong ?? emphasis;
                parent.appendChild(element);
            }
            last = tokenPattern.lastIndex;
        }
        parent.appendChild(document.createTextNode(source.slice(last)));
    }
});
