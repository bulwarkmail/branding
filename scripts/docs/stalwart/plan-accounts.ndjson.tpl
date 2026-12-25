{"@type":"create","object":"Account","value":{"nora":{"@type":"User","name":"nora","domainId":"${DOMAIN_ID}","description":"Nora Lindqvist","credentials":{"0":{"@type":"Password","secret":"${ACCOUNT_PASSWORD}"}}}}}
{"@type":"create","object":"Account","value":{"bob":{"@type":"User","name":"bob","domainId":"${DOMAIN_ID}","description":"Bob Chen","credentials":{"0":{"@type":"Password","secret":"${ACCOUNT_PASSWORD}"}}}}}
{"@type":"create","object":"Account","value":{"support":{"@type":"Group","name":"support","domainId":"${DOMAIN_ID}","description":"Support"}}}
{"@type":"update","object":"Http","value":{"usePermissiveCors":true,"rateLimitAuthenticated":{"count":100000,"period":60000},"rateLimitAnonymous":{"count":100000,"period":60000}}}
