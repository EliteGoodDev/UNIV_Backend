const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
require("dotenv").config();

const nftSystemRoutes = require('./routes/nftSystemRoutes');
const nftNameRoutes = require('./routes/nftNameRoutes');
const nftCreatorSignRoutes = require('./routes/nftCreatorSignRoutes');
const { withdrawFeesAndDeposit } = require('./withdrawFee.js'); // Import the function

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// Add request logging
app.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

// Basic route for checking if server is alive
app.get("/", (req, res) => {
    res.json({ 
        message: "Welcome to Universe-Solana Backend",
        status: "active",
        timestamp: new Date().toISOString()
    });
});

// API Routes
app.use('/api/nftsystem', nftSystemRoutes);
app.use('/api/nftname', nftNameRoutes);
app.use('/api/nftcreatorsign', nftCreatorSignRoutes);

// Configure cron job
const configureCronJobs = () => {
    cron.schedule('0 * * * *', async () => {
        console.log(`[${new Date().toISOString()}] Starting scheduled fee withdrawal...`);
        try {
            await withdrawFeesAndDeposit();
            console.log(`[${new Date().toISOString()}] Successfully completed fee withdrawal`);
        } catch (error) {
            console.error(`[${new Date().toISOString()}] Error in fee withdrawal:`, error);
        }
    });
    console.log('Cron jobs configured successfully');
};

// 404 handler
app.use('*', (req, res) => {
    console.log(`404 - Route not found: ${req.originalUrl}`);
    res.status(404).json({
        error: 'Route not found',
        path: req.originalUrl,
        method: req.method
    });
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error(`Error: ${err.stack}`);
    res.status(500).json({ error: 'Something went wrong!' });
});

// Keep the server alive with a ping
const keepAlive = () => {
    app.get('/ping', (req, res) => res.json({ status: 'alive' }));
    setInterval(() => {
        console.log('Keeping service alive...');
    }, 280000); // Ping every 4.6 minutes
};

// Start server
app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
    console.log(`Server environment: ${process.env.NODE_ENV || 'development'}`);
    configureCronJobs();
    keepAlive();
});
