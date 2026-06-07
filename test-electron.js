console.log('Starting test...');
console.log('electron module:', typeof require('electron'));
const { app } = require('electron');
console.log('app object:', app);
console.log('app.whenReady:', app.whenReady);
