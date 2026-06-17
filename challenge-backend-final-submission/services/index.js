const fastify = require('fastify')({ logger: true });
const listenMock = require('../mock-server');
const { fetchWithRetry } = require('../utils/resilientFetch');

fastify.get('/getUsers', async (request, reply) => {
    const resp = await fetch('http://event.com/getUsers');
    const data = await resp.json();
    reply.send(data); 
});

fastify.post('/addEvent', async (request, reply) => {
  try {
    const resp = await fetchWithRetry('http://event.com/addEvent', {
      method: 'POST',
      body: JSON.stringify({
        id: new Date().getTime(),
        ...request.body
      })
    });
    const data = await resp.json();
    reply.send(data);
  } catch(err) {
    fastify.log.error(err);
    reply.status(503).send({ error: "Service Unavailable", message: err.message });
  }
});

fastify.get('/getEvents', async (request, reply) => {  
    const resp = await fetch('http://event.com/getEvents');
    const data = await resp.json();
    reply.send(data);
});

fastify.get('/getEventsByUserId/:id', async (request, reply) => {
    const { id } = request.params;
    const user = await fetch('http://event.com/getUserById/' + id);
    const userData = await user.json();
    const userEvents = userData.events;
    
    // Concurrently fetch all events
    const eventPromises = userEvents.map(eventId => 
        fetch('http://event.com/getEventById/' + eventId).then(res => res.json())
    );
    const eventArray = await Promise.all(eventPromises);
    
    reply.send(eventArray);
});

fastify.listen({ port: 3000 }, (err) => {
    listenMock();
    if (err) {
      fastify.log.error(err);
      process.exit();
    }
});
