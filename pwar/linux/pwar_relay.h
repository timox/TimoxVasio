#ifndef PWAR_RELAY_H
#define PWAR_RELAY_H

#define PWAR_MAX_IP_LEN 64
#define PWAR_MAX_NAME_LEN 64

typedef struct {
    char stream_ip[PWAR_MAX_IP_LEN];
    int stream_port;
    int passthrough_test;
    int buffer_size;
    char receive_name[PWAR_MAX_NAME_LEN]; /* PipeWire node playing the audio from Windows */
} pwar_config_t;

int pwar_cli_run(const pwar_config_t *config);

#endif /* PWAR_RELAY_H */
