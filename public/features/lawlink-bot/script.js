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
        if (!question || askButton.disabled) return;

        addMessage(question, 'user');
        userInput.value = '';
        askButton.disabled = true;
        userInput.disabled = true;
        typingIndicator.classList.add('active');

        try {
            const response = await fetch(`${baseURL}/api/ask`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ question })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'The assistant could not answer right now.');

            await typeResponse(data.answer || 'I could not create an answer. Please try again.', data.references);

        } catch (error) {
            addMessage(error.message || 'Sorry, I encountered an error processing your request. Please try again later.', 'bot');
            console.error('Error:', error);
        } finally {
            typingIndicator.classList.remove('active');
            askButton.disabled = false;
            userInput.disabled = false;
            userInput.focus();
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

    async function typeResponse(text, references) {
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
        addKanoonReferences(messageDiv, references);
        chatContainer.scrollTo({ top: chatContainer.scrollHeight, behavior: 'smooth' });
    }

    function addKanoonReferences(message, references) {
        if (!references || references.status === 'not_applicable') return;

        const section = document.createElement('section');
        section.className = 'source-panel';
        const heading = document.createElement('h3');
        heading.textContent = 'Indian Kanoon search';
        section.appendChild(heading);

        if (references.results?.length) {
            const note = document.createElement('p');
            note.className = 'source-note';
            note.textContent = 'Search results are provided as reading leads. Open the source to review the full text.';
            section.appendChild(note);

            const list = document.createElement('div');
            list.className = 'source-list';
            references.results.slice(0, 4).forEach(result => {
                const card = document.createElement('article');
                card.className = 'source-card';
                const link = document.createElement('a');
                link.href = result.url;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.textContent = result.title || 'Open Indian Kanoon document';
                card.appendChild(link);
                if (result.snippet) {
                    const snippet = document.createElement('p');
                    snippet.textContent = result.snippet;
                    card.appendChild(snippet);
                }
                list.appendChild(card);
            });
            section.appendChild(list);
        } else {
            const messageByStatus = {
                timeout: 'Indian Kanoon took too long to respond.',
                rate_limited: 'Indian Kanoon is limiting automated searches right now.',
                unavailable: 'Indian Kanoon could not be reached right now.',
                no_results: 'No matching documents were returned.'
            };
            const messageText = document.createElement('p');
            messageText.className = 'source-note';
            messageText.textContent = messageByStatus[references.status] || 'No matching documents were returned.';
            section.appendChild(messageText);
        }

        if (references.searchUrl) {
            const searchLink = document.createElement('a');
            searchLink.className = 'source-search-link';
            searchLink.href = references.searchUrl;
            searchLink.target = '_blank';
            searchLink.rel = 'noopener noreferrer';
            searchLink.textContent = 'Open this search on Indian Kanoon ↗';
            section.appendChild(searchLink);
        }

        message.appendChild(section);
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
