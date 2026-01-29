const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');

const app = express();
const port = 3001;

// Middleware
app.use(cors()); // Enable CORS for all origins for development
app.use(express.json()); // To parse JSON request bodies

// In-memory data store for worlds and their connected clients
const worlds = {}; // { worldName: { clients: Set<WebSocket>, worldData: any, players: Map<clientId, playerState> } }
let clientIdCounter = 0;

// HTTP Server Setup
app.get('/api/worlds', (req, res) => {
    console.log('GET /api/worlds');
    res.json(Object.keys(worlds));
});

app.post('/api/worlds/:worldName', (req, res) => {
    const worldName = req.params.worldName;
    console.log(`POST /api/worlds/${worldName}`);
    if (worlds[worldName]) {
        return res.status(409).send(`World '${worldName}' already exists.`);
    }

    worlds[worldName] = {
        clients: new Set(),
        worldData: req.body, // Expecting initial world data from the client
        players: new Map(),
    };
    console.log(`World '${worldName}' created.`);
    res.status(201).send(`World '${worldName}' created successfully.`);
});

const server = http.createServer(app);

// WebSocket Server Setup
const wss = new WebSocket.Server({ server });

wss.on('connection', (ws) => {
    const clientId = ++clientIdCounter;
    ws.clientId = clientId; // Assign a unique ID to the client
    ws.worldName = null; // World client is currently in

    console.log(`Client ${clientId} connected.`);

    ws.on('message', (message) => {
        const msg = JSON.parse(message);
        console.log(`Received message from client ${clientId} in world ${ws.worldName}:`, msg);

        switch (msg.type) {
            case 'joinWorld':
                const worldName = msg.worldName;
                if (!worlds[worldName]) {
                    ws.send(JSON.stringify({ type: 'error', message: `World '${worldName}' does not exist.` }));
                    return;
                }
                
                // If client was in another world, remove them first
                if (ws.worldName && worlds[ws.worldName]) {
                    worlds[ws.worldName].clients.delete(ws);
                    worlds[ws.worldName].players.delete(ws.clientId);
                    // Notify others in old world that this player left
                    worlds[ws.worldName].clients.forEach(client => {
                        if (client !== ws && client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ type: 'playerLeave', playerId: ws.clientId }));
                        }
                    });
                }

                ws.worldName = worldName;
                worlds[worldName].clients.add(ws);
                console.log(`Client ${clientId} joined world '${worldName}'.`);

                // Initialize player state
                worlds[worldName].players.set(clientId, { id: clientId, x: 0, y: 0, /* other player properties */ });

                // Send world data to the joining client
                ws.send(JSON.stringify({
                    type: 'worldUpdate',
                    worldData: worlds[worldName].worldData,
                    clientId: clientId // Send client's own ID
                }));

                // Send current player list to the joining client
                const playersInWorld = Array.from(worlds[worldName].players.values());
                ws.send(JSON.stringify({ type: 'playerList', players: playersInWorld }));

                // Notify other clients in the world that a new player joined
                worlds[worldName].clients.forEach(client => {
                    if (client !== ws && client.readyState === WebSocket.OPEN) {
                        client.send(JSON.stringify({ type: 'playerJoin', player: worlds[worldName].players.get(clientId) }));
                    }
                });
                break;

            case 'playerMove':
                if (ws.worldName && worlds[ws.worldName]) {
                    const player = worlds[ws.worldName].players.get(clientId);
                    if (player) {
                        player.x = msg.x;
                        player.y = msg.y;
                        // Broadcast player movement to all other clients in the same world
                        worlds[ws.worldName].clients.forEach(client => {
                            if (client !== ws && client.readyState === WebSocket.OPEN) {
                                client.send(JSON.stringify({ type: 'playerUpdate', player: player }));
                            }
                        });
                    }
                }
                break;
            
            case 'chat':
                if (ws.worldName && worlds[ws.worldName]) {
                    const message = `Client ${clientId}: ${msg.message}`;
                    worlds[ws.worldName].clients.forEach(client => {
                        if (client.readyState === WebSocket.OPEN) {
                            client.send(JSON.stringify({ type: 'chat', message: message }));
                        }
                    });
                }
                break;

            default:
                console.warn(`Unhandled message type: ${msg.type}`);
        }
    });

    ws.on('close', () => {
        console.log(`Client ${clientId} disconnected.`);
        if (ws.worldName && worlds[ws.worldName]) {
            worlds[ws.worldName].clients.delete(ws);
            worlds[ws.worldName].players.delete(ws.clientId);
            // Notify others in the world that this player left
            worlds[ws.worldName].clients.forEach(client => {
                if (client.readyState === WebSocket.OPEN) {
                    client.send(JSON.stringify({ type: 'playerLeave', playerId: ws.clientId }));
                }
            });
            // If no clients left in a world, optionally clean it up
            if (worlds[ws.worldName].clients.size === 0) {
                delete worlds[ws.worldName];
                console.log(`World '${ws.worldName}' cleaned up as it has no active clients.`);
            }
        }
    });

    ws.on('error', (error) => {
        console.error(`Client ${clientId} error:`, error);
    });
});

server.listen(port, () => {
    console.log(`Server listening on http://localhost:${port} and ws://localhost:${port}/ws`);
});
